# Plan: CenTauR-Pipeline in Recon Studio

Stand: 08.12.2026. Noch nicht begonnen.

## Hintergrund

- **Neue CenTauR-Skala (CTR).** Das alte CenTauRz von 2023 wird abgelöst.
- **Standardmethode.** Sie berechnet mit SPM12 eine SUVR (SUVRStd).
  - Referenzregion: graue Substanz des unteren Kleinhirns.
  - Fünf ROIs: Universal, Meta Temporal, Mesial Temporal, Temporoparietal, Frontal.
- **Umrechnung in CTR.** Für jeden Tracer und jede ROI gilt eine lineare Gleichung aus dem Joint Propagation Model (JPM): CTR = a·SUVRStd − b.
- **Anker der Skala.**
  - 0 CTR: kognitiv unauffällige Kontrollen, Aβ− und Tau−.
  - 100 CTR: jüngere Alzheimer-Patienten (AD), Aβ+ und Tau+.
- **Cut-points** (Paper von 2026, noch am PDF prüfen):
  - Visuelle Positivität: Meta Temporal 17,9 CTR.
  - Staging: Mesial Temporal 39,0 CTR; Temporoparietal 25,5 bzw. 62,8 CTR.
- **Kalibrierung nach GAAIN.**
  - Level A, eigene Pipeline gegen SUVRStd: Steigung 0,98–1,02, Achsenabschnitt ±2 CTR, R² > 0,98.
  - Level B, abweichende Methode: Zusammenhang annähernd linear, R² > 0,7.
  - Stichprobe für Level B: mindestens 50 Probanden, davon je ≥ 15 CU Aβ−, AD Aβ+ und CU/MCI Aβ+.
  - Level B ist der Rahmen für die PET-only- und die CT-Route.
- **GAAIN-Referenzdaten.** Beide Datensätze enthalten T1-MRT, Tau-PET und vorberechnete SUVRStd-Werte. Diese Werte sind die Referenz für den Vergleich mit dem MR-Standard; die MATLAB-Pipeline muss nicht selbst laufen.
  - Flortaucipir (FTP): 100 Probanden (50 AD, 50 CU Aβ−).
  - MK-6240: 50 Probanden (15 CU Aβ−, 24 MCI Aβ+, 11 AD).
- **Vorhandener Code.** Die Centiloid-Pipeline (`src/centiloid/pipeline.ts`) lässt sich weitgehend wiederverwenden:
  - PET → T1 rigide, T1 → MNI152 affin, optional mit DCT-Verformung.
  - Ohne T1: Normalisierung direkt auf eine PET-Vorlage, auch mit adaptiven Komponenten (`templateComponents`).
  - CT-Normalisierung auf `spm12_Transm` bzw. `clinical_scct`, mit Test.
  - Die Masken lädt der Nutzer selbst, wie bei Centiloid (GAAIN-Bedingungen).

## Phase 0 – Grundlagen klären (≈ 1 Tag)

1. Das PDF des Papers von 2026 lesen. Tabelle 1, die Cut-points und die Zeitfenster prüfen.
2. `CenTauR_Pipelines_ROIs_2.0.zip` herunterladen, nur nach `data/` (git-ignoriert), und klären:
   - Raum und Auflösung der ROIs (MNI oder MCALT?);
   - ob die Referenzmaske enthalten ist;
   - welche Schritte das MATLAB-Skript genau ausführt: Segmentierung, Maske c1+c2 ≥ 0,5, Glättung.
3. Die FTP- und MK-6240-Datensätze laden. Format der SUVRStd-Tabellen und Zeitfenster prüfen.
4. Vorlagenraum festlegen. Weichen die ROIs vom MNI152 2009c der App ab, wird einmal von MNI nach MCALT transformiert; das bekommt einen eigenen Test.

## Phase 1 – MR-Route und Level-A-Replikation (≈ 3–4 Tage)

- **Neues Modul `src/centaur/`**, aufgebaut wie `src/centiloid`:
  - `rois.ts`: lädt das GAAIN-ZIP bzw. die NIfTI-Masken.
  - `centaur.ts`: Tabelle 1 (5 Tracer × 5 ROIs), Umrechnung SUVR → CTR, Cut-point-Flags.
  - `pipeline.ts`: nutzt die vorhandene Normalisierung, berechnet ROI-Mittelwerte und teilt durch die Referenz.
- **Varianten, die verglichen werden:**
  - affine gegen nichtlineare Normalisierung. Mesial Temporal ist klein, daher könnte nichtlinear hier, anders als bei Centiloid, besser sein.
  - ROI ohne Maske gegen ROI geschnitten mit einer Parenchym-Maske (GM+WM der Vorlage ≥ 0,5).
  - Eine Segmentierung je Proband wäre bei Bedarf die nächste Ausbaustufe.
- **Level-A-Replikation** auf FTP (n = 100) und MK-6240 (n = 50): App-SUVR → CTR gegen SUVRStd → CTR.

## Phase 2 – PET-only-Route (≈ 3–4 Tage, ersetzt C3 für Tau)

- **Tau-PET-Vorlage je Tracer**, gebaut aus den MR-normalisierten Bildern:
  - je ein Mittelbild für CU Aβ− und AD, verwendet als zwei adaptive Komponenten;
  - mit Hirnmaske;
  - Off-Target-Bindung niedrig gewichten: Plexus choroideus, Meningen, Basalganglien.
- **Keine Zirkularität.** Die Vorlagen werden in 5-facher Kreuzvalidierung ohne die jeweiligen Testprobanden gebaut. Nur die Vorlage, die in der App mitgeliefert wird, entsteht aus allen Probanden; dafür braucht es die GAAIN-Freigabe.
- **Level-B-Kalibrierung:** PET-only-SUVR → SUVRStd linear und kreuzvalidiert, danach → CTR.

## Phase 3 – CT-Route (≈ 2–3 Tage Code)

- **Ablauf:**
  - CT auf die CT-Vorlage normalisieren, wie bisher in der App: erst NMI, dann Korrelation.
  - PET über die Hardware-Registrierung übernehmen; optional rigide nachkorrigieren.
  - Danach ROIs, SUVR und Level-B-Kalibrierung.
- **Datenlage.** Die GAAIN-Daten enthalten kein CT.
  - Für einen Vergleich mit dem MR-Standard braucht es eigene Tau-PET/CT-Fälle, zu denen ein T1 vorliegt. Ethikvotum bzw. retrospektive Nutzung klären.
  - Ohne solche Daten wird die Route nur technisch geprüft: Phantom-Tests wie `ctNormalize.test.ts` und Sichtprüfung. Im Abstract wäre sie dann ein Ausblick.

## Phase 4 – Oberfläche (≈ 2 Tage)

- **Panel „CenTauR“** neben Centiloid:
  - Auswahl des Tracers: FTP, MK-6240, PI-2620, RO948, GTP1.
  - Auswahl der Route: MRT, CT oder PET-only. Zu jeder Route wird die Kalibrierstufe angezeigt (Level A oder B).
  - Routen, die für einen Tracer nicht kalibriert sind, sind gesperrt.
  - ROI-ZIP laden.
  - Hinweis auf das Zeitfenster: FTP 80–100 min, MK-6240 90–110 min.
- **Ausgabe:**
  - Tabelle mit SUVR und CTR für alle 5 ROIs;
  - Flags für Positivität und Stadium;
  - ROI-Overlay auf dem normalisierten PET zur Kontrolle;
  - CSV-Export.
- **Sonstiges:** i18n (DE/EN), Handbuch und README. Disclaimer: „Forschung, kein Medizinprodukt“.

## Phase 5 – Funktionstests als Validierung

- **Unit-Tests (vitest):**
  - Umrechnung nach Tabelle 1 und die Cut-points;
  - Laden der ROIs;
  - Phantom mit bekannter SUVR je ROI, das nach bekannter Fehllage und Verformung wiedergefunden werden muss;
  - Phantom-CT für die CT-Route.
- **Validierungsskripte** in `recon-publication/validation/m5-centaur/` (Node, gleiche Module wie die App):
  1. MR-Route gegen SUVRStd (Level A);
  2. PET-only gegen SUVRStd (Level B, kreuzvalidiert);
  3. CT gegen MR, falls eigene Daten vorliegen;
  4. Wiederholbarkeit: 3 Läufe mit bitgleichen Ergebnissen, auch bei Start aus einer Fehllage.
- **Endpunkte:**
  - R², Steigung und Achsenabschnitt;
  - Bland-Altman in CTR (Bias, Grenzen der Übereinstimmung);
  - ICC;
  - Übereinstimmung der Positivität bei 17,9 CTR (κ) und der Stadien;
  - Fehlerrate der Normalisierung.
- Ergebnisse unter `results/m5/`, nur Kennzahlen, keine Bilddaten.

## Phase 6 – Conference Abstract (EANM 2027)

- Abgabefrist voraussichtlich im Frühjahr 2027, noch prüfen.
- **Titel-Idee:** „MRI-free tau PET quantification on the CenTauR scale in a browser application: validation of PET-only and CT-based spatial normalisation against the standard method“.
- **Aufbau:**
  - Ziel;
  - Methoden: GAAIN FTP (n = 100) und MK-6240 (n = 50), drei Routen, Level A bzw. B;
  - Ergebnisse: Kennzahlen je ROI, Übereinstimmung der Positivität;
  - Schluss: Ist CTR ohne MRT gleichwertig?

## Zeitbedarf und Branches

- Etwa 3 Wochen für Code und Validierung, ohne Datenbeschaffung für das CT.
- Commits nur auf `Centaur`. Nach dem Abschluss geht die Arbeit nach `main` und `claude/dicom-analysis-editing-eo62o6`.

## Offene Punkte

1. **CT-Daten.** Gibt es lokale Tau-PET/CT-Fälle (FTP, MK-6240 oder PI-2620), zu denen ein T1-MRT vorliegt?
2. **GAAIN-Freigabe.** Die Nutzungsbedingungen verbieten „derivative works“ ohne schriftliche Genehmigung. Das betrifft PET-only-Vorlagen und Level-B-Koeffizienten aus GAAIN-Daten, wenn sie in der App mitgeliefert werden. Vorab bei info@gaain.org anfragen. Für das Abstract allein (nur Kennzahlen) ist das weniger kritisch.
3. **Tracer.** Mit FTP beginnen, dann MK-6240 hinzunehmen. Für PI-2620, RO948 und GTP1 gibt es keine GAAIN-Daten; dort bleibt nur die MR-Route, und sie ist dort nicht selbst geprüft.

## Quellen

- GAAIN CenTauR-Projekt: https://www.gaain.org/centaur-project
- Moscoso Rial, Leuzy et al., Alzheimers Dement 2026;22:e71886: https://pmc.ncbi.nlm.nih.gov/articles/PMC13722786
- Leuzy et al. 2024 (JPM): https://doi.org/10.1002/alz.13908
- Externe Validierung: https://www.ncbi.nlm.nih.gov/pmc/articles/PMC12726716/
- Villemagne et al. 2023 (CenTauRz, abgelöst): https://pmc.ncbi.nlm.nih.gov/articles/PMC10326476/
- JPM-Code: https://github.com/larslau/JPM
- GAAIN-Nutzungsbedingungen: https://www.gaain.org/terms-of-use/
