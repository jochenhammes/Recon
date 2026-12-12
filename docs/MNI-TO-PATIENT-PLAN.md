# Plan: Rücktransformation Standardraum → Patientenraum

## Ziel

Unter **Standardraum** gibt es einen dritten Schritt **„Zurück in den Patientenraum“**. Er bringt einen beliebigen
Datensatz aus dem MNI-Raum über die inverse Verformung in den Raum des Patienten, also auf das T1, das PET oder einen
anderen coregistrierten Datensatz. Beispiele:

- z-Karte der Kortexdicke entlang der eigenen Rinde im Original-T1;
- SUVR-Bilder, parametrische Kinetik-Karten (BPnd, Ki, R1) und IMCALC-Ergebnisse aus dem MNI-Raum;
- Atlanten und VOIs (CerebrA, Schaefer, Centiloid-VOIs) als Labelbild im Patientenraum, z. B. zur Qualitätskontrolle;
- fremde MNI-Datensätze, z. B. aus SPM oder CAT12.

Die Verformung stammt aus der eigenen Normalisierung, oder sie wird als Datei geladen: SPM/CAT12 `iy_*.nii` direkt,
`y_*.nii` mit Invertierung in der App. Die App kann die inverse Verformung auch als `iy_*.nii` speichern.

## Ausgangslage im Code

- `Normalization` (`src/normalization/model.ts`) hält nur das **Pull-back-Feld** `field`. Es gibt für jedes Voxel des
  Vorlagenrasters die Position im Subjekt an (LPS, mm), wie SPMs `y_*.nii`. Dazu kommt der affine Anteil `affine`
  (Subjekt → Vorlage); für importierte Felder ist er die Einheitsmatrix.
- `transferToStandardSpace` (`App.tsx`) zieht damit Datensätze in die Vorlage (`pullbackPositions` +
  `runResample`). Labelbilder werden nach dem nächsten Nachbarn übernommen, dynamische Serien Frame für Frame.
- `yfield.ts` liest und schreibt `y_*.nii` (5D, RAS ↔ LPS). Es warnt, wenn ein `iy_*.nii` geladen wird, liest es aber
  nicht.
- Die App hält **eine** aktuelle Normalisierung (`normalization`-State). Centiloid, Kortexdicke und der Bereich
  Standardraum überschreiben sie gegenseitig. Datensätze im Standardraum tragen nur `derivedFrom.space` und
  `derivedFrom.normalization` (die Art), aber nicht, *welche* Normalisierung es war.

Für die Rückrichtung braucht man die **Umkehrabbildung**: zu jeder Position im Patientenraum die Position in der
Vorlage. Sie existiert bisher nicht.

## Methode: Invertieren der Verformung

Gesucht ist für jeden Punkt `p` (Subjekt, mm) der Vorlagenpunkt `x` mit `y(x) = p`. Dabei ist `y` das Pull-back-Feld,
trilinear interpoliert.

1. **Startwert** aus dem affinen Anteil: `x₀ = A · p`. Für importierte Felder (A = Einheitsmatrix) wird A vorher per
   kleinster Quadrate aus Feldstichproben geschätzt (`y(x) ≈ A⁻¹ x`).
2. **Fixpunkt-Iteration:** `x ← x + A_lin · (p − y(x))`, wobei `A_lin` der lineare Teil von A ist. Bei der glatten
   DCT-Verformung der App (Verschiebungen bis 70 mm, langsam veränderlich) konvergiert das in 5–15 Schritten.
   - Abbruch bei einem Restfehler |y(x) − p| < 0,05 mm.
   - Punkte, die nach 30 Schritten über 0,5 mm Restfehler haben, gelten als nicht invertierbar. Das passiert in
     gefalteten Bereichen und außerhalb der Vorlage; dort entsteht NaN.
   - Ein Anteil nicht invertierbarer Hirnvoxel über 1 % erzeugt eine Warnung, wie die Faltungsgrenze.
3. **Ersatzverfahren, falls die Iteration in der Praxis nicht reicht** (z. B. bei stark verformten CAT12-Feldern):
   Inversion durch Streuen über Tetraeder, wie `spm_diffeo('invdef')`. Das Verfahren ist aufwendiger, aber robust.
   Es wird erst gebaut, wenn die Tests mit echten Feldern es verlangen.
4. **Speicher:** Ein Inversfeld für ein 1-mm-T1 (256³) bräuchte rund 200 MB. Deshalb wird es auf einem **groben
   Hilfsraster** (2 mm, Bounding Box des Subjekts) berechnet. Wie bei `resampleField` wird für jedes Zielraster nur der
   glatte Rest gegenüber dem affinen Anteil trilinear interpoliert. Exportiert wird nur auf Wunsch auf dem Zielraster.

**Neues Modul** `src/normalization/inverse.ts`:

- `invertNormalization(n, bbox, spacing)` gibt `InverseField { grid, positions, affine, unresolvedFraction }` zurück.
- `inversePositions(inv, targetGeometry, subjectToWorld)` liefert für jedes Zielvoxel die Vorlagenposition.
- Die Berechnung läuft im Worker. Der vorhandene Resample-Worker wird um diese Positionsberechnung erweitert.

## Daten und Zuordnung

- **Normalisierungen je Subjekt:** `normalizations: Record<subjectId, Normalization>` statt eines einzelnen States.
  Centiloid, Kortexdicke und der Standardraum-Bereich legen ihre Normalisierung dort ab. Der Bereich Standardraum zeigt
  die des gewählten Subjekts.
- **Herkunft:** Neues Feld `derivedFrom.normalizationOf = subjectId`. So findet die Rücktransformation zu jedem
  MNI-Datensatz automatisch die passende Verformung und das Subjekt. Fremde MNI-Datensätze haben keine Herkunft; dort
  wählt man das Subjekt von Hand.
- **Projektdatei:** speichert die Normalisierungen je Subjekt (wie bisher das Feld). Das Inversfeld wird nicht
  gespeichert, sondern beim ersten Gebrauch neu berechnet (Sekunden). Ein importiertes `iy_*.nii` wird gespeichert, weil
  es sich nicht neu berechnen lässt.
- **Ergebnis:** neue Datensätze „… · Patient (YC101_MR)“ mit `derivedFrom { space: "nativ", via: "inverse",
  sourceId }`. Die Anzeige wechselt in den Patientenraum: Referenz ist das Subjekt, und die bisherigen
  Patientenraum-Overlays bleiben erhalten.

## Oberfläche (Bereich Standardraum)

**Neue Karte „3 · Zurück in den Patientenraum“** unter „2 · Datensätze im Standardraum“:

- **Verformung:** automatisch die Normalisierung des Subjekts, mit Art und Datum. Alternativ:
  - `iy_*.nii laden` (SPM/CAT12-Inversfeld);
  - `y_*.nii laden` und in der App invertieren.
- **Zielraster:** ein Datensatz im Patientenraum. Vorgabe ist das Subjekt (T1); wählbar ist jedes coregistrierte Bild,
  z. B. das PET-Raster.
- **Datensätze:** Mehrfachauswahl aller Datensätze im Standardraum (MNI-Kopien, z-Karten, SUVR, Kinetik-Karten,
  Atlanten, geladene MNI-NIfTI). Vorausgewählt ist der aktive Datensatz.
- **Interpolation:** linear oder kubisch. Labelbilder werden immer nach dem nächsten Nachbarn übertragen, dynamische
  Serien Frame für Frame.
- **Optionen:**
  - Maske „nur innerhalb des Gehirns des Patienten“ (aus der FastSurfer-Hirnmaske, falls vorhanden);
  - Hinweis auf die Auflösung (2-mm-Daten wirken auf dem 1-mm-T1 blockig; kubisch glättet das).
- **Knopf** „In den Patientenraum übertragen“, mit Fortschritt und Abbruch.
- **Status:** Anteil nicht invertierbarer Voxel und mittlerer Restfehler (QC).
- **Export:** „Als iy_*.nii speichern“, auf dem Zielraster, SPM-kompatibel (RAS, mm in Vorlagenkoordinaten).

Die vorhandene Karte „SPM / CAT12-Verformungsfeld“ bekommt dazu `iy_*.nii laden/speichern`. Die bisherige Warnung bei
einem geladenen `iy_` wird zum Angebot „als Inversfeld übernehmen“.

## Einbindung in die Analysen

- **Kortexdicke:** Option „z-Karte auch im Patientenraum“. Am saubersten werden nicht die z-Werte selbst
  zurückgezogen, sondern die **Mittelwert- und SD-Karte** für das Profil. Dann gilt
  z = (Dicke im Patientenraum, 8 mm geglättet in der eigenen Rinde − Mittelwert) / SD, und zwar exakt in der
  Kortexmaske des T1. So folgt die Farbe der individuellen Rinde im Original-T1 ohne zweimalige Interpolation.
- **SUVR / Centiloid:** SUVR-Bild und VOIs (Kortex-Ziel-VOI, Kleinhirn) zurück auf T1 und PET, zur Kontrolle der
  VOI-Lage im Patienten.
- **Kinetik:** parametrische Karten aus dem MNI-Raum zurück auf das PET- bzw. T1-Raster.
- **IMCALC / Ebenen-Menü:** Kontextaktion „In den Patientenraum …“ an jedem Standardraum-Datensatz. Sie springt in die
  neue Karte und wählt den Datensatz vor.

## Umsetzungsschritte

- **RT1 – Kern:** `inverse.ts` (Startwert, Fixpunkt-Iteration, grobes Hilfsraster, Restfehler und NaN) im Worker.
  - Tests: Ein rein affines Feld wird exakt invertiert (< 0,01 mm gegenüber `invert4`). Für eine synthetische
    DCT-Verformung mit bis zu 15 mm Verschiebung gilt |y(iy(p)) − p| < 0,1 mm im Gehirn. Gefaltete Bereiche werden
    als NaN erkannt.
- **RT2 – Dateien:** `iy_*.nii` lesen und schreiben in `yfield.ts`; das Inversfeld wird auf das Zielraster
  ausgewertet.
  - Tests: Hin- und Rückweg über die Datei; die RAS/LPS-Konvention stimmt mit SPM überein (gleiche Prüfgrößen wie
    bei `y_`).
- **RT3 – Zuordnung:** Normalisierungen je Subjekt, `derivedFrom.normalizationOf`, Projektdatei (abwärtskompatibel:
  eine alte Einzel-Normalisierung wird dem Subjekt zugeordnet).
  - Tests: Laden und Speichern, Centiloid und Kortexdicke überschreiben sich nicht mehr.
- **RT4 – Oberfläche:** Karte 3, `transferToPatientSpace` in `App.tsx` (gemeinsame Resample-Logik mit
  `transferToStandardSpace`), Kontextaktion, i18n DE/EN.
- **RT5 – Einbindung und Doku:** z-Karte der Kortexdicke im Patientenraum; SUVR, VOIs und Kinetik über die Karte;
  Handbuch (Kapitel Standardraum, Kortexdicke, SUVR, Kinetik) und README.
  - Browser-Test: YC101 Kortexdicke mit z im T1; AD01 PiB SUVR und Centiloid-VOIs zurück auf T1 und PET.
  - Rundweg: T1 → MNI → Patient, Korrelation mit dem Original > 0,95, Dice der Hirnmaske > 0,95.

## Prüfgrößen (nur Funktionsprüfung, keine Validierung im Paper)

- Restfehler der Inversion im Gehirn: Median < 0,1 mm, 99. Perzentil < 0,5 mm.
- Rundweg Label → MNI → Patient: Dice je DKT-Region > 0,8 (2-mm-Zwischenraster).
- Optional, wenn ein SPM/CAT12-Lauf vorliegt: das eigene invertierte `y_` gegen dessen `iy_`, mittlere Abweichung
  < 1 mm.

## Offene Punkte

- **Affine Matrizen anderer Programme** (FSL `.mat`, ANTs `.txt`/`.mat`, SPM `_sn.mat`) als Verformung laden: nicht
  Teil dieses Plans. Bei Bedarf als Erweiterung der Karte, weil diese Formate eigene Konventionen haben.
- **Modulation:** Für Volumen- oder Dichtekarten (z. B. GM-Dichte) wäre eine Jacobi-Korrektur nötig. SUVR, z-Werte und
  parametrische Karten sind Intensitäten und werden nicht moduliert.
- **Auflösung:** Daten im 2-mm-MNI-Raum bleiben auch im 1-mm-T1 2-mm-Information; die Anzeige wird nur feiner.

## Stand der Umsetzung

| Schritt | Stand |
|---|---|
| RT1 Kern | `src/normalization/inverse.ts` (Fixpunkt-Inversion auf 2-mm-Hilfsraster, Residuum gegen den affinen Anteil, `inversePositions`, `inverseAtPoints`), Worker `src/workers/inverse.worker.ts`. Tests: affin exakt, nichtlineare Verformung (8 mm) Rundweg Median < 0,1 mm, 99. Perzentil < 0,5 mm, Bild-Rundweg. Laufzeit MNI 2 mm: Inversion ≈ 3 s, Positionen für 256³ ≈ 2 s. |
| RT2 Dateien | `iy_*.nii` schreiben (`buildInverseDeformationField`) und als Inversfeld lesen (`inverseFromField`, affine Anpassung + Residuum); Test Datei-Rundweg. |
| RT3 Zuordnung | `normalizations` (bis zu 6, Schlüssel Subjekt · Vorlage · Art) statt einer einzelnen; `derivedFrom.normalizationKey` an allen Standardraum-Datensätzen (auch SUVR, IMCALC, Kinetik); Projektdatei mit Normalisierungen und importierten `iy_`-Feldern, alte Projektdateien werden übernommen. |
| RT4 Oberfläche | Karte „3 · Zurück in den Patientenraum“, Kontextaktion „In den Patientenraum …“ in der Datensatzliste, QC-Hinweis, `iy_`-Export auf dem Raster des Subjekts. Karten mit NaN (z-Karten) werden normiert interpoliert. |
| RT5 Einbindung | Kortexdicke: z-Karte zusätzlich im Patientenraum entlang der eigenen Rinde (Norm-Mittelwert/SD über die inverse Verformung an jedem Kortexvoxel). SUVR, VOIs und Kinetik-Karten laufen über Karte 3. |
