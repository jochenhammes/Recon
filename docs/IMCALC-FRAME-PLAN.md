# Plan: Frame aus einer 4D-Datei extrahieren (IMCALC)

## Ausgangslage

- 4D-NIfTI (dim[4] > 1) und dynamische DICOM-Serien werden als **ein** Datensatz geladen.
  - Angezeigt und gerechnet wird das (zeitgewichtete) **Mittelbild**.
  - Die einzelnen Frames liegen in `dataset.dynamic.frames`, mit Zeiten aus BIDS-JSON, DICOM oder pixdim[4].
- IMCALC rechnet heute nur mit dem Mittelbild; dynamische Datensätze tragen dort den Hinweis „Mittelbild“.
- Testdateien (Drive, nur lokal im Scratchpad, werden nicht ins Repo übernommen):
  - `CenTauR_MK6240_adaptive_MNI2009c_2mm.nii.gz` – Mittelwert-SUVR,
  - `CenTauR_MK6240_SD_MNI2009c_2mm.nii.gz` – SD-SUVR.
  - Beide 97 × 115 × 97 × **2** (2 mm, MNI 2009c), float32, ohne Frame-Zeiten (pixdim[4] = 0).
  - Laut Beschreibung im Header sind die 2 Volumes die Gruppen *neg/pos* (n = 15/35), also keine Zeitframes.
  - Typischer Einsatz: Volume 1 (neg) als Mittelwert- bzw. SD-Karte für die Z-Transformation.

## Umsetzung

1. **Kern** in `src/imcalc/frames.ts` (rein, testbar):
   - `extractFrame(dynamic, index)` gibt eine Kopie des Frames zurück.
   - `meanOfFrameRange(dynamic, from, to)` mittelt zeitgewichtet über die Dauer; ohne Zeiten wird gleich gewichtet.
   - `frameLabel(dynamic, i)` liefert „Frame 2“ bzw. „Frame 2 (5–10 min)“, wenn Zeiten bekannt sind.
2. **IMCALC-Modus „Frame“** in `ImcalcPanel.tsx`, als fünfter Knopf neben Linear / Zwei Datensätze / Gruppe / Z-Transformation:
   - Datensatz wählen; angeboten werden nur 4D-Datensätze, mit Anzeige der Frame-Zahl.
   - Auswahl:
     - **ein Frame** (Liste mit Nummer und, falls vorhanden, Zeit);
     - **alle Frames einzeln**: n Datensätze;
     - **Mittel über Frames von–bis**, z. B. ein statisches 50–70-min-Bild aus einer dynamischen Serie.
   - Der Ergebnisname ist vorbelegt (`{Name} · Frame 2` bzw. `{Name} · Frames 3–5`) und änderbar.
   - Ohne 4D-Datensatz erscheint der Hinweis „Keine 4D-Datensätze geladen“.
3. **Ergebnis** in `App.tsx` über das vorhandene `addImcalcResult`:
   - Es entsteht ein normaler 3D-Datensatz auf demselben Raster, mit derselben Lage (Registrierung) und derselben Einheit wie das Original.
   - Die SUV-Skalierung wird wie bei den anderen IMCALC-Operationen in die Werte übernommen.
   - Raum-Vermerk und Normalisierungsschlüssel werden mitgenommen. Ein Frame eines MNI-Datensatzes bleibt also im Standardraum und lässt sich z. B. zurück in den Patientenraum bringen.
   - Der neue Datensatz kann in allen IMCALC-Modi verwendet werden (Z-Transformation: Mittelwert- und SD-Karte), ebenso exportiert und in der Projektdatei gespeichert.
4. **Schnellzugriff** in der Datensatzliste: für 4D-Datensätze *⋯ → Frame extrahieren …*. Das öffnet IMCALC im Modus „Frame“ mit diesem Datensatz.
5. **i18n** (DE/EN), Handbuch (Abschnitt IMCALC), README-Zeile.

## Tests

- **Unit** (`frames.test.ts`):
  - der richtige Frame (Kopie, keine Referenz);
  - Grenzen des Index;
  - zeitgewichtetes Mittel mit und ohne Zeiten;
  - Beschriftungen.
- **Browser** (Playwright, Testdateien aus dem Drive-Ordner):
  - beide Dateien laden, je Frame 1 und 2 extrahieren;
  - prüfen, dass die Werte an Stichproben-Voxeln den Volumes der Datei entsprechen (Abgleich mit einem eigenen Python-Leseskript);
  - Frame 1 Mittelwert und Frame 1 SD als Kohortenkarten in der Z-Transformation verwenden;
  - Konsolenfehler protokollieren; Screenshot.
- `tsc`, `oxlint`, `vitest` grün.

## Nicht Teil des Plans

- Ein 4D-Ergebnis (Teilmenge der Frames als neue 4D-Serie) und das Umsortieren von Frames.
- Das Speichern einzelner Frames geht über den vorhandenen Export des neuen Datensatzes. Ein eigener 4D-Export entfällt.

## Stand der Umsetzung

- Umgesetzt wie geplant: `src/imcalc/frames.ts` (+ Tests), IMCALC-Modus „Frame“, Schnellzugriff *⋯ → Frame extrahieren …*,
  Handbuch, README, i18n.
- Zusätzlich: NIfTI ohne pixdim[4] bekommt beim Laden weiterhin 1 min je Frame als Platzhalter, jetzt aber mit Kennzeichen
  `timesAssumed` – IMCALC zeigt dann keine (falschen) Zeiten und mittelt gleich gewichtet.
- Browser-Test mit beiden CenTauR-Dateien: Frames einzeln, Einzelframe und Mittel 1–2 extrahiert; Werte an vier Stellen
  identisch mit der Datei (nächster Voxel); Mittel 1–2 = Mittelbild des Originals; Z-Karte aus Frame 2 gegen
  Mittelwert/SD Frame 1 rechnerisch korrekt; keine Konsolenfehler.
