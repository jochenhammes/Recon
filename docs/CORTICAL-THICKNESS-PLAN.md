# Plan: Kortexdicke aus T1-MRT (Branch `cortical-thickness`)

## Kontext

- **Ziel:** Recon Studio bestimmt aus einem T1-MRT die Kortexdicke.
  - Ergebnis ist eine Dickenkarte (mm) im Patientenraum und im MNI-Raum.
  - Dazu eine Tabelle mit regionalen Mittelwerten.
- **Normdaten:** Die App liefert eine Mittelwert- und eine SD-Karte gesunder Kontrollen. Damit berechnet IMCALC die z-Karte: `zScore()` in `src/imcalc/imcalc.ts`. Das Panel wählt Datensätze mit „Mittelwert“/„SD“ im Namen automatisch aus.
- **Rahmenbedingungen:**
  - Alles läuft im Browser.
  - Die CSP erlaubt nur Verbindungen zum eigenen Server, deshalb liegen Modelle und Normkarten in `public/`.
  - Nur Lizenzen, die eine Weitergabe erlauben.
- **Branch:** neuer Branch `cortical-thickness` von `main`; Commits nur dort.

## Recherche: öffentliche Modelle und Methoden

| Kandidat | Was | Code-Lizenz | Gewichte | Eignung für die App |
|---|---|---|---|---|
| **FastSurferCNN / VINN** (Deep-MI) | 2,5D-Segmentierung, aparc.DKT+aseg (Kortex mit DKT-Parzellierung, WM, subkortikal), 0,7–1 mm | Apache-2.0 | Checkpoints in den GitHub-Releases; Lizenz der Gewichte nicht separat genannt → bei Deep-MI klären | **Favorit:** genaue Kortexgrenzen, die DKT-Regionen kommen direkt mit, ONNX-Export möglich. Die Dicke selbst kommt aus `recon-surf`, das FreeSurfer braucht → eigene Dickenberechnung nötig. |
| **brainchop** mindmap / mindsnap (MeshNet) | GM/WM/CSF bzw. 104 DK-Regionen; für den Browser gebaut (tfjs/WebGPU), wenige 100 kB | MIT | MIT (Hugging Face, mindgrab-Karte) | Sehr schnell und klein, aber ungenauere Ränder. Fallback bzw. Schnellmodus; mindgrab als Skull-Strip. |
| **DL+DiReCT** (Rebsamen 2020) | DeepSCAN-Segmentierung plus ANTs-DiReCT → Dickenkarte und DK-Tabelle; r = 0,89 zu FreeSurfer | BSD-3 | nicht angegeben | Nicht für den Browser; mögliche Referenz für eine spätere Validierung. |
| **SynthSeg** (Billot) | Kontrast-agnostisch, robust bei klinischen Scans | Apache-2.0 | unklar (ggf. FreeSurfer-Lizenz) | Wegen der unklaren Lizenz der Gewichte zurückgestellt. |
| **ANTsPyNet DeepAtropos + KellyKapowski** | 6 Gewebeklassen (HCP), DiReCT-Dicke | Apache-2.0 | figshare, ohne Lizenzangabe | Möglich, aber die Gewichte sind lizenzrechtlich unklar. |
| **CAT12 (PBT)** | Projektionsbasierte Dicke | GPL | – | Nur als Methode/Literatur; der GPL-Code wird nicht übernommen. |

- **Dickenalgorithmus:**
  - Es gibt keine Browser-Implementierung. Wir bauen ihn selbst als **Laplace-/Euler-Dicke** (Jones 2000; Yezzi & Prince 2003): Laplace-Gleichung zwischen der WM-Grenze (0) und der Pial-/CSF-Grenze (1), dann die Weglängen L0 + L1 entlang der Feldlinien als PDE.
  - Er ist deterministisch, voxelbasiert, gut testbar und lizenzfrei.
  - Teilvolumen wird über die Softmax-Wahrscheinlichkeiten berücksichtigt (Subvoxel-Grenzen).
  - DiReCT (diffeomorph) wäre eine spätere Option.
- **Normdaten:**
  - Öffentliche Normkarten auf der Oberfläche (z. B. Spectral Normative Modeling, fs_LR 32k) passen nicht zu einer Voxel-Pipeline. Die Normkarten müssen **mit derselben Pipeline** entstehen.
  - Datenbasis: **IXI**, CC BY-SA 3.0, etwa 580 gesunde Erwachsene von 20–86 Jahren, 3 Londoner Kliniken, 1,5 T und 3 T.
  - Die abgeleiteten Karten dürfen mit Namensnennung unter CC BY-SA weitergegeben werden.
  - OASIS und NKI haben eigene Nutzungsvereinbarungen (DUA) und kommen deshalb nicht in Frage.

## Was der Code schon kann (Analyse von `origin/main`)

- **ONNX:**
  - Registry `CT_MODELS` in `src/segmentation/ctSegment.ts`;
  - Laden der Modellteile mit Cache und SHA-Prüfung: `loadModelMeta`, `loadModelBytes`;
  - Worker `src/workers/ctseg.worker.ts` (WebGPU, sonst WASM, mit Watchdog);
  - `slidingWindow()` in `src/segmentation/infer.ts`.
- **Lücken bei ONNX:**
  - Es gibt nur Argmax-Labels, keine Wahrscheinlichkeiten.
  - `normalizeForModel` ist auf CT/HU ausgelegt.
  - Es gibt keinen 2,5D-Ablauf.
- **Gehirn:**
  - Es gibt **keine T1-Gewebesegmentierung**. GM/WM/CSF existieren nur als MNI-Prior (`src/brain/catalog.ts`, `restrictToGm` in `App.tsx`).
  - Die Normalisierung ist affin plus DCT (`src/normalization/warp.ts`, `estimateNormalization` und `transferToStandardSpace` in `App.tsx`).
  - Es gibt nur Pull-back (Vorlage ← Subjekt), kein inverses Feld. Deshalb wird die Dicke im Subjektraum berechnet und dann in den MNI-Raum gezogen.
- **Wiederverwendbar:**
  - `distanceMap()` (exakte EDT in mm) in `src/segmentation/metrics.ts`;
  - `connectedComponents()` in `src/tumor/segment.ts`;
  - `gaussianSmooth()` in `src/edit/filters.ts`;
  - `resampleAtPoints`, `pullbackPositions`;
  - `regionStats()` und `labelStatsCsv()` in `src/atlas/atlas.ts`;
  - `groupMeanSd()` und `zScore()` in `src/imcalc/imcalc.ts`;
  - Card-Muster `CentiloidPanel.tsx`;
  - Persistenz über `sessionState()` in `App.tsx`;
  - `csvWithInfo`, `withPatientId`.
- **Fehlt noch:** Laplace-/PDE-Löser, Skelettierung und allgemeine Morphologie (dilate/erode).

## Umsetzung

### Phase 0 – Klären (≈ 1 Tag)

1. Lizenz der FastSurfer-Gewichte (Releases, Model Card) prüfen; bei Unklarheit bei Deep-MI nachfragen. Fallback ist brainchop (MIT).
2. FastSurferCNN (VINN, 3 Ansichten) nach ONNX exportieren, in Python, in einem eigenen Verzeichnis.
   - Größe (Ziel < 100 MB, ggf. fp16) und Laufzeit mit onnxruntime-node (CPU) messen.
   - Prüfen, dass das Ergebnis mit dem PyTorch-Ergebnis übereinstimmt.
3. IXI-T1 herunterladen (nur `data/`, git-ignoriert) und die Demografie (Alter, Geschlecht, Klinik) laden.

### Phase 1 – Gehirnsegmentierung im Browser (≈ 3–4 Tage)

- **Modell:** `public/models/fastsurfer-vinn/`, gesplittete `.onnx.part`-Dateien plus `model.json` und `NOTICE.txt`, wie bei `totalseg-*`.
- **Vorverarbeitung** in `src/brain/conform.ts`:
  - auf 1 mm isotrop und 256³ in LIA-Orientierung bringen, uchar-Skalierung wie bei FastSurfer;
  - die Geometrie bleibt im Weltkoordinatensystem (`core/geometry`), sodass die Labels exakt auf das Original zurückgerechnet werden.
- **Inferenz:** `loadModelBytes`, das Worker-Gerüst und die Backend-Wahl aus `ctseg.worker.ts` werden wiederverwendet.
- **Neu dazu:**
  - eine Registry `BRAIN_MODELS` mit eigener Modellkarte;
  - eine MRT-Normalisierung `kind: "mri"`: Perzentil-Skalierung im Kopf, statt HU;
  - ein 2,5D-Ablauf `slicewise()` neben `slidingWindow()`: Schichtstapel je Ansicht, Mittelung der Wahrscheinlichkeiten der drei Ansichten;
  - ein Ausgabeweg, der neben dem Argmax auch die **Wahrscheinlichkeiten für Kortex und WM** (Float32) liefert, wie es die Dickenberechnung braucht.
- **Ausgabe:** Labelkarte (aparc.DKT+aseg) und Wahrscheinlichkeiten für Kortex und WM. Die Labeltabelle steht in `src/brain/dktLabels.ts`.

### Phase 2 – Dickenberechnung (≈ 3 Tage)

- **Neues Modul `src/thickness/`:**
  - `laplace.ts`: Laplace zwischen WM (Potential 0) und Außengrenze (CSF/Hintergrund, 1) im Kortex, mit Gauss-Seidel/SOR, Multigrid optional, Float32. Der Sulcus-Kontakt (aneinanderliegende Kortexbänke) wird über eine Skelettierung des CSF getrennt; einfache Variante wie bei CAT12-PBT/ANTs.
  - `eulerThickness.ts`: Yezzi-Prince-PDE für L0 und L1, Dicke = L0 + L1, Begrenzung auf 0–6 mm.
  - `regional.ts`: Mittelwert und Median je DKT-Region und je Hemisphäre, globaler Mittelwert.
    - Läuft über `regionStats()` mit den FastSurfer-Labels im Subjektraum. Ein Atlas-Warp und ein inverses Feld sind dafür nicht nötig.
    - Gemittelt wird nur über die Mittelfläche des Kortex (Potential ≈ 0,5), damit Randvoxel das Ergebnis nicht verzerren.
  - Neue Hilfsfunktionen `morphology.ts` (dilate/erode) und eine Skelettierung für den Sulcus-Kontakt, aufbauend auf `distanceMap()`.
- **Worker:** `src/workers/thickness.worker.ts` nach dem Muster der anderen Worker.

### Phase 3 – MNI-Raum und Normkarten (≈ 3–4 Tage, viel Rechenzeit)

- **Patient → MNI:**
  - T1 wird über die vorhandene Normalisierung auf MNI152 2009c gebracht (affin plus DCT, `src/normalization`).
  - Die Dicke wird mit `pullbackPositions()` + `resampleAtPoints()` gezogen, wie `transferToStandardSpace`.
  - Die Dicke wird nur innerhalb der Kortexmaske übertragen: normierte Faltung (Dicke·Maske und Maske getrennt glätten und dividieren), FWHM 8 mm, 2-mm-Raster.
  - Grund: Am Rand vermischt die Interpolation sonst Dicke mit 0.
- **Normkarten**, Skript im Recon-Repo unter `scripts/normative/build_thickness_ixi.ts` (Node, dieselben Module wie die App; die IXI-Daten liegen nur lokal in `data/`):
  - Alle IXI-Probanden durch die Pipeline schicken und pro Voxel eine Regression rechnen: Dicke = β0 + β1·Alter + β2·Alter² + β3·Geschlecht + β4·Feldstärke.
  - Ausgegeben werden die β-Karten, die Residuen-SD-Karte und die Kortex-Häufigkeitskarte.
  - Die Residuen-SD kann altersabhängig modelliert werden: Regression auf |Residuum|.
  - Ablage unter `public/normative/thickness-ixi/` mit NOTICE (CC BY-SA 3.0, IXI-Nennung).
- **In der App, Karte „Kortexdicke“:**
  - Der Nutzer gibt Alter, Geschlecht und Feldstärke ein, die Werte werden aus DICOM vorbefüllt.
  - Die App erzeugt daraus zwei Datensätze: „Kortexdicke Mittelwert (IXI, 67 J., w, 3 T)“ und „Kortexdicke SD (…)“.
  - Diese Namen werden von IMCALC automatisch erkannt. Optional gibt es den Knopf „z-Karte direkt berechnen“, der `zScore()` aufruft.
  - Die z-Karte wird nur in Voxeln angezeigt, in denen ≥ 80 % der Kontrollen Kortex hatten.
  - Dazu kommen regionale z-Werte, mit Mittelwert und SD aus den IXI-Regionswerten im Subjektraum.

### Phase 4 – Oberfläche (≈ 2 Tage)

- **Karte „Kortexdicke“** im Bereich Gehirn, neben Centiloid und SUVR, nach dem Muster von `CentiloidPanel.tsx`:
  - T1 auswählen, Segmentierung starten (Fortschritt, Backend-Anzeige);
  - Overlays: Segmentierung, Dickenkarte (Farbskala 0–5 mm), z-Karte;
  - Tabelle mit den Regionen (Dicke, z) über das Tabellen-Overlay, CSV-Export;
  - Normkarten erzeugen, mit Hinweis auf die Gültigkeit: Alter 20–86 J., T1 MPRAGE-ähnlich, 1,5/3 T.
- Ergebnisse kommen in die Projektdatei `.recon`.
- Dazu i18n (DE/EN), Handbuch, README und Lizenzhinweise (`THIRD-PARTY-LICENSES.txt`).

### Phase 5 – Tests

- **Unit-Tests (vitest):**
  - Phantom aus konzentrischen Kugelschalen mit bekannter Dicke (1,5 / 2,5 / 4 mm) bei 1 mm Voxeln: Fehler < 0,2 mm;
  - gefaltete Schale mit Sulcus-Kontakt;
  - Konform-Schritt hin und zurück;
  - Labeltabelle;
  - normierte Faltung;
  - Normkarte → Mittelwert/SD für ein gegebenes Alter.
- **Funktionsprüfungen während der Entwicklung** (nur im Recon-Repo; keine Validierung im Paper, keine Änderungen an `recon-publication`):
  1. Der ONNX-Export liefert dieselben Labels wie PyTorch-FastSurfer (Dice je Label > 0,99), als einmalige Prüfung beim Export.
  2. Plausibilitätsprüfung an einigen IXI-Probanden, die nicht für die Normkarten verwendet werden:
     - globale Dicke etwa 2–3 mm, das typische Muster (dünn V1/präzentral, dick temporopolar/insulär) und die Alterssteigung des globalen Mittelwerts;
     - die z-Werte der Kontrollen liegen um 0 mit einer SD von etwa 1.
  3. Die Kennzahlen kommen nur in den Commit-Text bzw. ins Handbuch. Es entstehen keine Ergebnisdateien mit Bilddaten.
- Eine formale Validierung (gegen DL+DiReCT/FreeSurfer, Test-Retest) ist für später vorgemerkt und gehört nicht zu diesem Plan.

## Verifikation

- `tsc`, `lint`, `vitest`, `build` grün.
- Playwright: IXI-T1 laden → Segmentierung → Dicke → Normkarten → IMCALC-z-Karte.
  - Keine CSP-Verstöße.
  - Laufzeit und Spitzen-RAM werden protokolliert.
- Ein Ergebnis wird visuell geprüft (Screenshot): Dickenkarte und z-Karte auf T1.

## Quellen

- FastSurfer: https://github.com/Deep-MI/FastSurfer (Apache-2.0)
- brainchop: https://github.com/neuroneural/brainchop (MIT), mindgrab: https://huggingface.co/neuroneural/mindgrab
- DL+DiReCT: https://github.com/SCAN-NRAD/DL-DiReCT (BSD-3); Rebsamen et al. 2020, https://www.ncbi.nlm.nih.gov/pmc/articles/PMC7643371/
- SynthSeg: https://github.com/BBillot/SynthSeg
- ANTsPyNet: https://github.com/antsx/antspynet
- Vergleich voxelbasierter Methoden mit FreeSurfer: https://link.springer.com/article/10.1007/s10548-021-00852-2
- Laplace-Methode: https://www.researchgate.net/publication/7150427_Measurement_of_Cortical_Thickness_in_3D_Brain_MRI_Data_Validation_of_the_Laplacian_Method
- Normkarten auf der Oberfläche (nicht kompatibel): https://github.com/sina-mansour/normative_brain_charts
- IXI (CC BY-SA 3.0): https://brain-development.org/ixi-dataset/

## Offene Punkte

- Die Lizenz der FastSurfer-Gewichte ist noch unklar. Ist sie nicht geklärt, wird brainchop (MIT) verwendet, das ungenauer ist.
- IXI deckt nur 20–86 Jahre ab und ist ein älterer Datensatz (2005–2006, 1,5/3 T). Die Normkarten sind ein Forschungswerkzeug; das steht in der Dokumentation.
- Kontrastmittel-T1 und Läsionen (Tumor, Infarkt) verfälschen Segmentierung und Dicke. Dafür gibt es einen Warnhinweis.
