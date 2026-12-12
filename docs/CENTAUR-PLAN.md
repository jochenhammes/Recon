# Plan: CenTauR-Pipeline in Recon Studio

Stand: 10.12.2026. Phase 1 begonnen (Code-Gerüst ohne Daten).

## Fortschritt

- 10.12.2026: `cortical-thickness` in `Centaur` gemergt.
- Normalisierung aus der Centiloid-Pipeline herausgelöst (`normalizePet` in `src/centiloid/pipeline.ts`), ROI-Mittelwert
  mit optionaler Parenchym-Maske (`maskMean` in `src/centiloid/vois.ts`); Centiloid unverändert.
- `src/centaur/`:
  - `rois.ts`: Laden der ROIs aus ZIP/NIfTI (Dateinamen bisher nur vermutet, nach Phase 0 schärfen), ROI-Mittelwerte,
    Parenchym-Schnitt nur für Ziel-ROIs.
  - `centaur.ts`: Tracer, Zeitfenster, Cut-points, SUVR → CTR, Level-B-Verknüpfung, Flags, biologisches Stadium,
    TRAILBLAZER-Tau-Gruppe. Tabelle 1 und 2 aus dem PDF übernommen (siehe unten).
  - `pipeline.ts`: `runCentaurPipeline`, `parenchymaMask`.
  - Tests: Umrechnung und Flags, ROI-Laden, Phantom (MR-Route, bekannte Fehllage, SUVR-Abweichung < 3 %).
- 10.12.2026: Paper gelesen (Moscoso Rial, Leuzy et al., Alzheimers Dement 2026;22:e71886, Datei liegt nur lokal vor).
  - Tabelle 1 (5 Tracer × 5 ROIs) übernommen; geprüft am Rechenbeispiel in § 3.2.1 (ADNI-FTP Meta Temporal:
    1,147 · x − 0,110 → 116,55 · x − 133,38, stimmt).
  - Tabelle 2 übernommen, dazu die Tau-Gruppen im Universal ROI (TRAILBLAZER-ALZ, § 4.3): niedrig < 16,1,
    mittel 16,1–68,7, hoch > 68,7 CTR.
  - Reihenfolge der Stadien (zuerst Temporoparietal, dann Mesial Temporal) ist unsere Lesart; das Paper nennt nur Stadien
    und Cut-points (Ref. 44). Bei Gelegenheit an Ref. 44 prüfen.
  - Zeitfenster: FTP 80–100 und MK-6240 90–110 min stehen im Text; die übrigen nur in Tabelle S1 (Supplement fehlt).
- **Wichtig für Phase 1 – so rechnet die Standardmethode (§ 2.1.2, Abb. 1):**
  - PET → T1 rigide; T1 mit SPM12 Unified Segmentation **mit MCALT-Priors** segmentiert;
  - die CenTauR-ROIs werden **in den nativen T1-Raum** zurücktransformiert (also nichtlinear, über die Segmentierung);
  - SUVR im Schnitt ROI ∩ (c1 + c2 ≥ 0,5) **des Probanden**, Referenz untere Kleinhirnrinde.
  - Folge für uns: Die ROIs liegen vermutlich im MCALT-Raum; die Parenchym-Maske sollte aus der Segmentierung des
    Probanden kommen, nicht aus der Vorlage. Kandidat: die FastSurfer-Segmentierung aus dem Kortexdicke-Modul
    (`src/thickness/`), auf das Vorlagenraster übertragen. Vorlagen-GM/WM bleibt die einfachere Variante.
  - Level A: Steigung 0,98–1,02, Achsenabschnitt ±2 CTR, R² > 0,98 gegen die GAAIN-SUVRStd (bestätigt, § 3.1).
  - Level B: lineare Regression auf SUVRStd, R² > 0,7, ≥ 50 Probanden mit je ≥ 15 CU Aβ−, AD Aβ+, CU/MCI Aβ+; Streudiagramm
    und Gleichung je ROI berichten; eigene ROIs müssen den CenTauR-ROIs entsprechen (bestätigt, § 3.2).
- 10.12.2026: GAAIN-Paket `CenTauR_Pipelines_ROIs_2` und MK-6240-Datensatz kommen über Google Drive (nur lokal unter
  `data/centaur/`, git-ignoriert).
  - `centaur_constants.csv` ist identisch mit unserer Tabelle 1.
  - `SPM12_Centaur.m` (Mayo, C. Schwarz) – Standardmethode im Detail:
    - PET → T1: `spm_coreg` NMI, sep [4 2], fwhm [7 7], Reslice mit B-Spline 4. Grades.
    - T1-Segmentierung mit `MCALT_tpm.nii` (ngaus 1/1/2/3/4/2, mrf 1, cleanup 1, reg [0 0.001 0.5 0.05 0.2],
      samp 3), Start über `spm_coreg` auf `MCALT_T1.nii`.
    - ROIs (`MCALT_*.nii`) und Referenz (`MCALT_voi_CerebGry_tau_2mm.nii`) über `iy_` mit Nearest Neighbour in den
      T1-Raum, Test `== 1`.
    - Referenzmittel **ohne** Gewebemaske; Ziel-ROIs im Schnitt mit c1 + c2 ≥ 0,5.
  - ROI-Sätze im Paket: `ROIs/CenTauR` (Original, SPM-MNI, 91×109×91, 2 mm, int8), `ROIs/CenTauR_to_MCALT`,
    `ROIs/CenTauR_to_MNI_nLin` (mit SPM12 auf MNI152 2009c asym verformt – **das ist der Vorlagenraum der App**; laut
    Readme liegen die Originale dort zu weit inferior/medial). Die App lädt bevorzugt den 2009c-Satz.
  - `CenTauR_results_MK6240.csv`: SUVR und CTR der Standardmethode je ROI, n = 50; `MK_anonymised_demo.csv`:
    Geschlecht, Alter, Diagnose, MMSE, CDR, Aβ-Status. Bilder: `<id>_T0_MK6240.nii`, `<id>_T0_MRI_T1W.nii`.
- 10./11.12.2026: Level-A-Läufe der MR-Route (`scripts/centaur/levelA.test.ts`, `vitest.validation.config.ts`),
  CTR App gegen CTR Standard, alle Probanden. Varianten:
  - `affine`: T1 → MNI affin, Gewebemaske aus der Vorlage.
  - `affine-seg`: affin, Gewebemaske aus der FastSurfer-Segmentierung des Probanden.
  - `warp`: DCT-Verformung auf Intensität (T1 gegen Vorlagen-T1) – verworfen, Frontal-ROI um bis zu 13 mm verschoben
    (Steigung 0,28).
  - `segwarp`: DCT-Verformung auf Gewebekontrast (FastSurfer-Labels → 0/0,5/1 gegen 0,5·GM + WM der Vorlage),
    Gewebemaske aus der Vorlage; `segwarp-seg`: dasselbe mit Gewebemaske des Probanden.
  - Ergebnis (Steigung / Achsenabschnitt / R², ✔ = Level A):

    | Tracer, Variante | Universal | Meta Temporal | Mesial Temporal | Temporoparietal | Frontal |
    |---|---|---|---|---|---|
    | MK-6240, affine | 0,931 / −0,5 / 0,995 | 0,876 / +0,8 / 0,991 | 0,870 / +1,3 / 0,983 | 0,914 / −0,2 / 0,995 | 0,885 / −0,8 / 0,984 |
    | MK-6240, affine-seg | 0,943 / −1,0 / 0,994 | 0,930 / −0,3 / 0,992 | 0,896 / +0,4 / 0,986 | 0,941 / −0,9 / 0,994 | 0,852 / −0,7 / 0,983 |
    | MK-6240, segwarp | 0,997 / +0,9 / 0,996 ✔ | 0,928 / +2,2 / 0,991 | 0,950 / +1,6 / 0,994 | 0,980 / +1,3 / 0,995 | 0,983 / +0,2 / 0,994 ✔ |
    | MK-6240, segwarp-seg | 1,006 / +0,5 / 0,998 ✔ | 0,983 / +1,2 / 0,997 ✔ | 0,959 / +1,4 / 0,995 | 1,004 / +0,7 / 0,997 ✔ | 0,950 / +0,5 / 0,995 |
    | FTP, affine | 0,945 / −1,5 / 0,991 | 0,876 / −3,5 / 0,985 | 0,972 / −0,5 / 0,971 | 0,920 / −2,3 / 0,991 | 0,977 / +2,4 / 0,986 |
    | FTP, affine-seg | 1,009 / +2,0 / 0,994 ✔ | 1,004 / +1,3 / 0,994 ✔ | 1,012 / +1,4 / 0,980 ✔ | 1,006 / +1,7 / 0,995 ✔ | 0,961 / +5,5 / 0,986 |
    | FTP, segwarp | 0,975 / −3,4 / 0,993 | 0,898 / −6,0 / 0,988 | 0,976 / −2,1 / 0,981 | 0,950 / −4,0 / 0,992 | 1,009 / −0,2 / 0,994 ✔ |
    | FTP, segwarp-seg | 1,031 / −0,4 / 0,994 | 1,009 / −1,7 / 0,994 ✔ | 1,014 / −1,1 / 0,981 ✔ | 1,024 / −0,5 / 0,995 | 1,006 / +2,5 / 0,994 |

    (n = 50 MK-6240, n = 100 FTP; FTP affine-seg Universal knapp an der Grenze, Achsenabschnitt +1,99.)
  - Folgerungen: Die Gewebemaske des Probanden ist entscheidend (wie in der Standardmethode). Die gewebebasierte
    Verformung hilft bei MK-6240 deutlich, bei FTP ist schon affin + eigene Maske gleichauf. Keine Variante besteht
    alle 5 ROIs bei beiden Tracern; Frontal und (MK-6240) Mesial Temporal sind die Schwachstellen.
  - Nächste Schritte: Frontal (dünnes dorsales Band) und Mesial Temporal (Plexus choroideus, Hippocampus-Rand)
    gezielt untersuchen; Maskenschnitt gegen SPM c1 + c2 vergleichen.
- 11.12.2026: Messung im nativen Probandenraum (`src/centaur/native.ts`, wie SPM12_Centaur.m: ROIs per Umkehrung
  des Felds in den 1-mm-Raum der FastSurfer-Segmentierung, PET B-Spline, Ziel-ROIs ∩ Gewebe des Probanden, Referenz
  ungeschnitten). Gleiche Normalisierung (segwarp, eigene Gewebemaske), verschiedene Messarten:

  | Tracer, Messung | Universal | Meta Temporal | Mesial Temporal | Temporoparietal | Frontal |
  |---|---|---|---|---|---|
  | MK-6240, Vorlagenraster linear | 1,006 / +0,5 / 0,998 ✔ | 0,983 / +1,2 / 0,997 ✔ | 0,959 / +1,4 / 0,995 | 1,004 / +0,7 / 0,997 ✔ | 0,950 / +0,5 / 0,995 |
  | MK-6240, Vorlagenraster B-Spline | 1,013 / +0,5 / 0,998 ✔ | 0,994 / +1,1 / 0,997 ✔ | 0,972 / +1,3 / 0,995 | 1,011 / +0,7 / 0,997 ✔ | 0,953 / +0,5 / 0,995 |
  | **MK-6240, nativ B-Spline** | 1,005 / +0,7 / 0,998 ✔ | 0,989 / +1,0 / 0,997 ✔ | 0,983 / +0,9 / 0,996 ✔ | 0,999 / +0,9 / 0,997 ✔ | 0,988 / +0,7 / 0,995 ✔ |
  | MK-6240, nativ linear | 0,997 / +0,7 / 0,998 ✔ | 0,978 / +1,0 / 0,997 | 0,969 / +0,9 / 0,996 | 0,991 / +0,9 / 0,997 ✔ | 0,984 / +0,7 / 0,995 ✔ |
  | MK-6240, nativ ohne Gewebeschnitt | 1,001 / +1,0 / 0,996 ✔ | 0,947 / +1,8 / 0,992 | 0,978 / +1,0 / 0,995 | 0,981 / +1,4 / 0,995 ✔ | 1,020 / +0,4 / 0,993 ✔ |
  | FTP, Vorlagenraster linear | 1,031 / −0,4 / 0,994 | 1,009 / −1,7 / 0,994 ✔ | 1,014 / −1,1 / 0,981 ✔ | 1,024 / −0,5 / 0,995 | 1,006 / +2,5 / 0,994 |
  | FTP, Vorlagenraster B-Spline | 1,037 / −0,3 / 0,994 | 1,020 / −1,4 / 0,994 | 1,028 / −0,8 / 0,981 | 1,030 / −0,4 / 0,995 | 1,012 / +2,5 / 0,994 |
  | **FTP, nativ B-Spline** | 1,021 / −0,9 / 0,996 | 1,010 / −1,9 / 0,995 ✔ | 1,030 / −1,3 / 0,985 | 1,013 / −1,0 / 0,996 ✔ | 1,015 / +0,6 / 0,995 ✔ |
  | FTP, nativ linear | 1,015 / −1,0 / 0,996 ✔ | 0,999 / −2,1 / 0,995 | 1,015 / −1,6 / 0,985 ✔ | 1,007 / −1,2 / 0,996 ✔ | 1,009 / +0,6 / 0,995 ✔ |
  | FTP, nativ ohne Gewebeschnitt | 0,972 / −3,7 / 0,994 | 0,916 / −5,5 / 0,990 | 0,999 / −2,3 / 0,985 | 0,947 / −4,2 / 0,993 | 1,010 / −2,5 / 0,994 |

  - Die Messung im nativen Raum löst Frontal und Mesial Temporal: **MK-6240 besteht Level A in allen 5 ROIs.**
  - FTP liegt knapp daneben: Steigungen 1,01–1,03, d. h. die App misst bei hohen Werten 1–3 % mehr. Mit linearer
    Interpolation 4 von 5 (Meta Temporal: Achsenabschnitt −2,08). Nächste Schritte: Referenzregion und PET → T1 bei FTP
    prüfen (FTP-Bilder haben andere Auflösung/Glättung), B-Spline-Ordnung (SPM: 4. Grad, wir: 3.).
- 11.12.2026: Methode der MR-Route festgelegt: segwarp + Gewebemaske des Probanden + Messung im nativen Raum, PET → T1
  auf 7 mm geglättetem PET geschätzt (FTP: Steigungen 1,005–1,026, 4 von 5 ROIs Level A). Getestet und verworfen:
  PET-Glättung vor der Messung (schadet MK-6240), Messung auf dem T1-Raster, Gewebemaske ±1 Voxel, Referenz mit
  Gewebeschnitt.
  - Kontrolle MK-6240 mit dieser Methode (n = 50): Universal 1,009 / +0,8, Meta 0,986 / +1,1, Mesial 0,988 / +0,5,
    Temporoparietal 1,000 / +1,0, Frontal 1,011 / +1,1 (Steigung / Achsenabschnitt in CTR, R² ≥ 0,994) – Level A in
    allen 5 ROIs.
  - Freigabe je Tracer (`MR_VALIDATION`): MK-6240 Level A; FTP Level B (`src/centaur/calibrations.ts`, Leave-one-out
    in CTR: Steigung 0,985–0,996, R² ≥ 0,985); PI-2620 freigegeben, aber **nicht validiert** (nur Gleichungen aus dem
    Paper, Ergebnis ohne Level); RO948 und GTP1 nicht freigegeben.
  - PI-2620 validieren: eigene Aufnahmen (PET + T1) mit `SPM12_Centaur.m` (MATLAB + SPM12) auswerten und gegen die App
    vergleichen; oder GAAIN nach Referenzdaten fragen.
- 11.12.2026: Supplement (alz71886-sup-0002) gelesen, Tabelle S1 übernommen: FTP 80–100, MK-6240 90–110,
  PI-2620 45–75, RO948 70–90, GTP1 60–90 min p. i. Supplementary Methods 1 beschreibt eine MR-lose Level-B-Kalibrierung
  für PI-2620 (LMU, 30–60 min, SPM-OldNorm auf eine eigene PI-2620-Vorlage) – Vorbild für unsere PET-only-Route (Phase 2).

- 11.12.2026: App-Einbau (Phase 4, MR-Route): `src/centaur/mrRoute.ts` (validierte Methode als eine Funktion, im Runner
  als Variante `app` gegen die Validierungsläufe geprüft: identisch bis 1e-5), Worker `src/workers/centaur.worker.ts`,
  Panel `src/ui/CentaurPanel.tsx` im SUVR-Tab. Segmentierung wird von der Kortexdicke wiederverwendet. Nicht validierte
  Tracer (PI-2620): CTR-Bereich für SUVR ± 3 % und Markierung „grenzwertig“ an den Cut-points.
- 11.12.2026: Recherche PI-2620-Daten: kein frei herunterladbarer Datensatz. Wege per Antrag: ADNI4 (LONI IDA, PI-2620 im
  Protokoll, Zahl freigegebener Scans offen), SCAN (NACC + LONI, PI-2620 bestätigt, Herkunft der Paper-Daten), HABS-HD
  (> 675 PI-2620, DAPC-Antrag), dazu Anfrage an die Korrespondenzautoren bzw. GAAIN nach den PI-2620-Referenzwerten.

- 12.12.2026: `cortical-thickness` gemergt (inverse Verformung, Rücktransformation in den Patientenraum). Typfehler
  beim Lesen alter Projekte (einzelne `normalization`) behoben. Centiloid-MR-Pfad im Browser nachgeprüft (GAAIN-FBB-
  Projekt, FBB 90–110 min, ganzes Kleinhirn): Y1001 −2,0 CL (veröffentlicht −1,1), 2002 8,3 (10,5), 1026 56,7 (45,2;
  identisch vor dem Merge, bekannte Einzelabweichung), 1022 147,4 (146,8). Plan für Phase 2 präzisiert.
- 12.12.2026: **Phase 2 abgeschlossen: PET-only erreicht Level B für MK-6240 und FTP** (5-fach kreuzvalidiert, Ergebnisse
  unter Phase 2). Beste Variante: affin, NMI, Vorlage = Mittel aller Probanden; nichtlineare Verformung verworfen. App:
  Weg „PET-only“ im CenTauR-Panel (`src/centaur/petRoute.ts`, identisch zur Variante `affine-all-nmi` im Runner),
  Vorlage vom Anwender geladen, Level-B-Kalibrierung aus den Out-of-fold-Werten (`PET_CALIBRATIONS`). Browser:
  MK-6240 Proband 31 Meta 128,6 CTR (Standard 135,0), FTP AD01 Meta 59,2 (63,7), gleiche Stadien und Tau-Gruppen,
  etwa 20 s je Lauf. `main` gemergt (SPECT-Rekonstruktion, Startbildschirm).
- 12.12.2026: PI-2620 im PET-only-Weg auswählbar, nur mit eigener Vorlage des Tracers (Vorlage eines anderen Tracers
  sperrt den Lauf; Vorlagen auf anderem MNI-Raster werden auf MNI152 2009c 2 mm umgerechnet). Ohne Kalibrierung:
  SUVR unverändert, CTR-Bereich für SUVR ± 10 % (`UNCALIBRATED_PET_SUVR_UNCERTAINTY`; unkalibrierte PET-only-SUVR wich
  bei MK-6240/FTP im Median 3–5 %, im 90. Perzentil 8–14 % von der Standardmethode ab), „nicht validiert“.
- 12.12.2026: **CT-Route umgesetzt** (`src/centaur/ctRoute.ts`, Phase 3), ohne CT-Daten nur über einen T1-Ersatz
  kalibriert und an Phantomen geprüft (Einzelheiten unter Phase 3). Browser: Ablauf mit Phantom-PET/CT durchgespielt.

## Hintergrund

- **Neue CenTauR-Skala (CTR).** Das alte CenTauRz von 2023 wird abgelöst.
- **Standardmethode.** Sie berechnet mit SPM12 eine SUVR (SUVRStd).
  - Referenzregion: graue Substanz des unteren Kleinhirns.
  - Fünf ROIs: Universal, Meta Temporal, Mesial Temporal, Temporoparietal, Frontal.
- **Umrechnung in CTR.** Für jeden Tracer und jede ROI gilt eine lineare Gleichung aus dem Joint Propagation Model (JPM): CTR = a·SUVRStd − b.
- **Anker der Skala.**
  - 0 CTR: kognitiv unauffällige Kontrollen, Aβ− und Tau−.
  - 100 CTR: jüngere Alzheimer-Patienten (AD), Aβ+ und Tau+.
- **Cut-points** (Tabelle 2 des Papers von 2026, geprüft):
  - Visuelle Positivität: Meta Temporal 17,9 CTR.
  - Staging: Mesial Temporal 39,0 CTR; Temporoparietal 25,5 (mäßig) bzw. 62,8 CTR (hoch).
  - Tau-Gruppen (TRAILBLAZER-ALZ): Universal 16,1 bzw. 68,7 CTR.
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

## Stand der Literatur (Recherche 12/2026)

Die Recherche war nicht systematisch: Wiley war nicht erreichbar, Kongressabstracts sind kaum erfasst. Vor der Einreichung PubMed sowie die AAIC- und HAI-Abstracts 2026/27 gezielt prüfen.

- **Ergebnis:** Keine Arbeit gefunden, die eine PET-only- oder CT-basierte Route **auf der neuen CTR-Skala** gegen die MR-Standardmethode (SUVRStd) validiert.
- **Villemagne et al. 2023** (CenTauRz, inzwischen abgelöst):
  - verglich CapAIBL (PET-only) mit SPM (MRT): r = 0,99 im Meta Temporal ROI, Dice der Masken 0,75;
  - nur als Nebenergebnis und auf der alten z-Skala.
- **Moscoso Rial, Leuzy et al. 2026:**
  - PI-2620-Daten der LMU wurden mit einer hauseigenen MR-losen Pipeline ausgewertet und über Level B auf CTR kalibriert;
  - zeigt, dass PET-only über Level B zulässig ist;
  - ein veröffentlichter Vergleich mit dem MR-Standard wurde nicht gefunden (Stand nur aus einer Zusammenfassung, Volltext prüfen).
- **Povala et al. 2026, Lancet Med Imaging Theranostics (HEAD-Studie):**
  - Methode: Low-dose-CT, begrenzt auf 0–80 HU, nichtlinear mit ANTs auf eine CT-Vorlage normalisiert; die Verformung wird auf das PET angewendet;
  - Daten: n = 387, MK-6240 und Flortaucipir in denselben Probanden;
  - Übereinstimmung mit PET-MR: R² 0,93–0,98, ICC 0,96–0,99, Positivität 92–97 % (κ 0,80–0,90);
  - **keine CenTauR-ROIs und kein CTR** (CerebrA, SUIT-Referenz);
  - wichtigste Vergleichsarbeit für unsere CT-Route.
- **Carlson et al. 2024, Imaging Neuroscience:**
  - Flortaucipir PET-only mit mehreren Vorlagen gegen FreeSurfer;
  - ICC 0,90 in ADNI (n = 921) und 0,81 in A4 (n = 447);
  - PET-only systematisch um 0,01–0,05 SUVR höher;
  - kein CenTauR.
- **petBrain 2025:** CenTauR-kalibriert und übereinstimmend mit der SPM-CenTauR-Pipeline, setzt aber MRT voraus. Die Autoren nennen PET-only-Lösungen für Tau ausdrücklich „selten“.

## Potenzial für wissenschaftliche Neuheit

1. **Erste Validierung MRT-freier Routen auf der CTR-Skala.**
   - PET-only und CT-basiert werden direkt gegen die offiziellen SUVRStd-Werte der GAAIN-Referenzdatensätze geprüft.
   - Maßstab sind die publizierten Level-A- und Level-B-Kriterien.
   - Bisherige Arbeiten nutzen entweder andere ROIs und Skalen (Povala, Carlson) oder die abgelöste z-Skala (Villemagne).
2. **Drei Routen in einem Werkzeug und auf denselben Daten.**
   - MRT, CT und PET-only teilen sich ROIs, Referenzregion, Interpolation und Kalibrierung.
   - Unterschiede gehen dadurch nur auf die räumliche Normalisierung zurück und nicht auf unterschiedliche Software.
   - In der Literatur gibt es dazu nur paarweise Vergleiche mit jeweils eigener Pipeline.
3. **Zwei Tracer mit unterschiedlicher Off-Target-Bindung.**
   - Flortaucipir und MK-6240 werden mit demselben Verfahren geprüft.
   - MK-6240 bindet stark in den Meningen, was besonders PET-only-Vorlagen belastet.
   - Lässt sich PET-only für beide gleich gut kalibrieren, ist das für die Übertragbarkeit auf weitere Tracer relevant.
4. **Adaptive Tau-Vorlage mit Kreuzvalidierung.**
   - Die Vorlage besteht aus zwei Komponenten (CU Aβ− / AD) und wird ohne die Testprobanden gebaut. Das vermeidet die Zirkularität, die Carlson et al. selbst als Einschränkung nennen (Vorlagen aus ADNI, höhere ICC in ADNI).
   - Methodisch ist das ein eigener Beitrag, auch über CenTauR hinaus.
5. **Klinische Relevanz der Entscheidungen.**
   - Neben R² und ICC wird die Übereinstimmung an den publizierten CTR-Cut-points ausgewertet: Positivität 17,9; Staging 39,0, 25,5 und 62,8.
   - Damit wird die Frage beantwortet, ob die MRT-freie Route die gleichen Entscheidungen liefert, etwa bei der Auswahl für Anti-Amyloid-Therapie oder bei Studieneinschlüssen.
6. **Zugänglichkeit.**
   - CTR wird im Browser berechnet, ohne Installation, ohne MATLAB/SPM und ohne MRT.
   - Das macht die Harmonisierung für Zentren nutzbar, die nur PET/CT haben, und passt zur Linie des Hauptpapers.

**Einschränkung:** Die CT-Route ist nur neu, wenn eigene Tau-PET/CT-Daten mit T1 vorliegen; die GAAIN-Daten enthalten kein CT. Ohne solche Daten trägt das Abstract die Neuheit über PET-only, und CT bleibt ein Ausblick mit Verweis auf Povala 2026.

## Phase 0 – Grundlagen klären (≈ 1 Tag)

1. ~~Das PDF des Papers von 2026 lesen. Tabelle 1, die Cut-points und die Zeitfenster prüfen.~~ Erledigt am 10.12.2026,
   bis auf Tabelle S1 (Supplement).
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

Stand 12.12.2026, nach dem Merge von `cortical-thickness` (Rücktransformation Standardraum → Patientenraum; die
Normalisierung selbst und damit MR-Route und Centiloid sind unverändert, Centiloid-MR im Browser nachgeprüft).

- **Vorlagen je Tracer** aus den MR-normalisierten Bildern der validierten MR-Route (`centaurMrRoute`):
  - PET über PET → T1 und die Verformung auf das MNI-2-mm-Raster, geteilt durch den Referenzmittelwert → SUVR-Bild
    (lokal zwischengespeichert in `data/centaur/petonly/`, lizenzpflichtiges Derivat);
  - Vorlage g = Mittelbild der Negativen (FTP: CU; MK-6240: Aβ−), adaptive Komponente c = Mittel der Positiven − g
    (FTP: AD; MK-6240: Aβ+, MCI und AD), wie bei der adaptiven Amyloid-Vorlage (`estimateWarp`, `components`);
  - Gewichtung mit der Hirnmaske; Off-Target (Plexus, Meningen, Basalganglien) nur dann eigens heruntergewichten, wenn
    die Ergebnisse es nahelegen.
- **Keine Zirkularität:** 5-fache Kreuzvalidierung, nach Gruppe geschichtet; Testprobanden fließen nie in ihre Vorlage
  ein. Nur die in der App mitgelieferte Vorlage entstünde aus allen Probanden (GAAIN-Freigabe nötig, siehe Offene Punkte).
- **Normalisierung ohne MRT**, Varianten `<Art>-<Vorlage>-<Kosten>` (`scripts/centaur/petOnly.test.ts`):
  - Art `affine` (NMI-Grobsuche, dann Kostenfunktion in der Hirnmaske), `warp` (+ DCT-Verformung auf PET-Intensität),
    `warpa` (+ adaptive Komponente);
  - Vorlage `neg` (Mittel der Negativen), `all` (Mittel aller), `pick` (neg oder pos, je nach besserer Kostenfunktion);
  - Kosten `ncc` oder `nmi`.
- **Messung** auf dem Vorlagenraster (es gibt kein subjekteigenes Gewebe): ROI-Mittel direkt (`grid`) und ROI ∩
  Gewebemaske der Vorlage (GM + WM ≥ 0,5, `gm`); Referenz ungeschnitten.
- **Bewertung** gegen SUVRStd:
  - roh in CTR (Level-A-Kriterien, erwartet nicht erfüllt);
  - **Level B:** PET-only-SUVR → SUVRStd linear, Leave-one-out über die Out-of-fold-Werte, dann CTR; Bericht Steigung,
    Achsenabschnitt, R², Bias, SD und ICC je ROI; Ziel R² > 0,7 in allen ROIs, praktisch SD nahe der MR-Route
    (3,6–6 CTR bei FTP).
- **Ergebnisse (12.12.2026)**, Leave-one-out-Level-B über die Out-of-fold-Werte, R² in CTR / SD Meta Temporal / ICC:

  | Variante | MK-6240 (n = 50) | FTP (n = 100) |
  |---|---|---|
  | `affine-all-nmi` | 0,93–0,98 / 7,5 / 0,97–0,99 | 0,96–0,98 / 7,8 / 0,98–0,99 |
  | `affine-pick-nmi` | 0,97 (Meta) / 8,9 | 0,98 (Meta) / 7,7 |
  | `affine-all-ncc` | 0,94–0,95 / 11,9 | 0,97 (Meta) / 9,1 |
  | `warp-all-nmi` | 0,81–0,84 / 20,0 | 0,96 (Meta) / 11,3 |

  - Erster Lauf (NCC gegen die Negativ-Vorlage): R² 0,56 bei MK-6240, Verformung ≈ 0,1 – das Tau-Muster zieht die
    Registrierung; NMI gegen das Mittel aller behebt das.
  - Roh (ohne Kalibrierung) wird Level A knapp verfehlt (MK-6240 Steigung 0,96–0,98, R² 0,94–0,98; FTP Steigung
    0,85–1,04); mit Level-B-Link mittlere Abweichung ≈ 0 CTR.
  - `:gm` (ROI ∩ Gewebe der Vorlage) ändert praktisch nichts; die App misst ungeschnitten.
  - Streuung etwa doppelt so groß wie bei der MR-Route (3,6–6 CTR); für Positivität und Staging nahe den Cut-points
    entsprechend vorsichtig lesen.
- **App** (umgesetzt): Route „PET-only“ im CenTauR-Panel mit eigener Level-B-Kalibrierung je Tracer. Die
  Vorlagen sind GAAIN-Derivate: bis zur Freigabe nur als vom Anwender selbst erzeugte Datei ladbar (Skript erzeugt sie
  lokal), nicht mitgeliefert. Akzeptiert werden das Mittelbild (3D) oder die 4D-Datei neg/pos des Vorlagen-Skripts,
  aus der das Mittel aller nach den Gruppengrößen der Beschreibung (`n=15/35`) gebildet wird.

## Phase 3 – CT-Route (≈ 2–3 Tage Code)

- **Ablauf** (umgesetzt 12.12.2026, `centaurCtRoute`):
  - PET → CT über die Hardware-Registrierung der PET/CT (gleiche Frame of Reference); bei getrennten Aufnahmen rigide
    NMI mit Grobsuche;
  - CT (−1000…2000 HU) affin auf `spm12_Transm` (NMI-Grobsuche, dann NCC), wie die CT-Normalisierung der App;
  - Brücke SPM-MNI → MNI152 2009c (`SPM_TO_MNI2009C`, affin): geschätzt zwischen den beiden ROI-Sätzen des
    GAAIN-Pakets (Original in SPM-MNI gegen `CenTauR_to_MNI_nLin`), Dice der abgebildeten ROIs 0,88–0,97 (ohne Brücke
    0,75–0,87; CT-Vorlage direkt auf das 2009c-T1 registriert schlechter, 0,68–0,84;
    `scripts/centaur/explore/spmBridge.test.ts`);
  - PET auf das 2009c-Raster, ROI-Mittel ungeschnitten (das CT liefert keine GM/WM), Level-B-Link, CTR.
- **Kalibrierung über einen T1-Ersatz:** Die CT-Route ist eine affine anatomische Normalisierung mit Messung auf dem
  Vorlagenraster. Dieselbe Messung nach T1 → MNI affin (Phase 1, Variante `affine`) ergibt mit Level-B-Link
  (Leave-one-out) R² 0,982–0,994 und SD 3,6–7,1 CTR (MK-6240) bzw. R² 0,970–0,991 und SD 5,2–8,3 CTR (FTP). Die
  Koeffizienten dieses Links stehen in `CT_CALIBRATIONS`. Annahme: Das CT findet dieselbe affine Lage wie das T1. Die
  App zeigt deshalb „Level B (T1-Ersatz, CT nicht validiert)“. Andere Tracer (PI-2620): ohne Link, SUVR ± 10 %.
- **Prüfung ohne CT-Daten:** Phantom (`src/centaur/ctRoute.test.ts`): Transmissionsvorlage als Pseudo-CT bewegt,
  skaliert und in HU umgerechnet, PET mit bekannten Werten in Boxen im 2009c-Raum; die SUVRs werden auf ± 0,05
  wiedergefunden, mit Hardware-Registrierung und mit rigider PET → CT-Registrierung (Start 6 mm / 3° daneben). Prüft
  Richtungen und Verkettung, nicht die Genauigkeit an echten CTs.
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
- **Übereinstimmung der Entscheidungen (12.12.2026, `scripts/centaur/agreement.test.ts`, `results/m5/`):** alle Links
  Leave-one-out, PET-only out-of-fold; CT = T1-affiner Ersatz. Übereinstimmung in % (κ):

  | Tracer, Route | Positiv (Meta ≥ 17,9) | Stadium (4 Stufen) | Tau-Gruppe (3 Stufen) | \|ΔCTR\| > 25 in einer ROI |
  |---|---|---|---|---|
  | MK-6240, MRT | 100 (1,00) | 94 (0,92) | 98 (0,97) | 0 / 50 |
  | MK-6240, PET-only | 100 (1,00) | 94 (0,92) | 88 (0,82) | 7 / 50 |
  | MK-6240, CT-Ersatz | 100 (1,00) | 96 (0,95) | 96 (0,94) | 2 / 50 |
  | FTP, MRT | 100 (1,00) | 97 (0,95) | 97 (0,95) | 0 / 100 |
  | FTP, PET-only | 97 (0,94) | 95 (0,92) | 93 (0,88) | 7 / 100 |
  | FTP, CT-Ersatz | 97 (0,94) | 95 (0,92) | 94 (0,90) | 4 / 100 |

  - Abweichungen nur bei Werten nahe den Cut-points; die Positivität kippt bei PET-only nie (MK-6240) bzw. in 3 von
    100 Fällen (FTP).
  - Große Abweichungen (> 25 CTR) bei PET-only: meist bei hohen CTR-Werten (Standard > 90 CTR) oder im kleinen
    Frontal-ROI (13 ml). Zwei Probanden weichen in mehreren ROIs gleichgerichtet ab und deuten auf eine ungenaue
    Registrierung: MK-6240 Nr. 39 (alle ROIs ≈ 30 % zu niedrig, Meta 65 statt 91 CTR) und FTP AD03 (Meta 123 statt
    96, Mesial 103 statt 66). Kein Fall kippt dadurch in der Positivität; beide Fälle für eine Qualitätskontrolle
    (Overlay, Kostenwert der Registrierung) nutzen.
- **Wiederholbarkeit (12.12.2026, `scripts/centaur/repeatability.test.ts`, `results/m5/centaur_repeatability_*.csv`):**
  App-Funktionen `centaurMrRoute` und `centaurPetRoute`, je 3 Probanden pro Tracer (MK-6240 1, 30, 39; FTP AD01, CU05,
  AD03, darunter die beiden PET-only-Ausreißer). Drei Läufe je Proband und Weg: bitgleich (12/12). Start aus einer
  Fehllage (PET-Header 15 mm verschoben, 8° gedreht): größte relative SUVR-Abweichung MRT-Weg 0,03–0,31 %, PET-only
  0,03–1,4 % (größte bei MK-6240 Nr. 1, Aβ−). Laufzeit in Node ≈ 1 min (MRT-Weg ohne Segmentierung), 14–19 s (PET-only).
- **Erledigt (12.12.2026):** Kontrollansicht im Panel (PET im MNI-Raum mit ROIs als Labels), Handbuch (Kapitel 7,
  „CenTauR (Tau-PET)“) und README, Abstract-Entwurf `docs/CENTAUR-ABSTRACT.md`.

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
2. **GAAIN-Freigabe.** Betrifft auch die SPM → 2009c-Brücke (aus den GAAIN-ROI-Sätzen geschätzt) und die
   CT-/PET-only-Koeffizienten. Die Nutzungsbedingungen verbieten „derivative works“ ohne schriftliche Genehmigung. Das betrifft PET-only-Vorlagen und Level-B-Koeffizienten aus GAAIN-Daten, wenn sie in der App mitgeliefert werden. Vorab bei info@gaain.org anfragen. Für das Abstract allein (nur Kennzahlen) ist das weniger kritisch.
3. **Tracer.** Mit FTP beginnen, dann MK-6240 hinzunehmen. Für PI-2620, RO948 und GTP1 gibt es keine GAAIN-Daten; dort bleibt nur die MR-Route, und sie ist dort nicht selbst geprüft.

## Quellen

- GAAIN CenTauR-Projekt: https://www.gaain.org/centaur-project
- Moscoso Rial, Leuzy et al., Alzheimers Dement 2026;22:e71886: https://pmc.ncbi.nlm.nih.gov/articles/PMC13722786
- Leuzy et al. 2024 (JPM): https://doi.org/10.1002/alz.13908
- Externe Validierung: https://www.ncbi.nlm.nih.gov/pmc/articles/PMC12726716/
- Villemagne et al. 2023 (CenTauRz, abgelöst): https://pmc.ncbi.nlm.nih.gov/articles/PMC10326476/
- JPM-Code: https://github.com/larslau/JPM
- GAAIN-Nutzungsbedingungen: https://www.gaain.org/terms-of-use/
- Povala et al. 2026, Low-dose CT for MRI-free quantification of tau PET (Lancet Med Imaging Theranostics, doi 10.1016/j.lanmit.2026.100007): https://pmc.ncbi.nlm.nih.gov/articles/PMC13662961
- Carlson et al. 2024, MRI-free processing of tau PET images for early detection (Imaging Neurosci, doi 10.1162/imag_a_00369): https://pmc.ncbi.nlm.nih.gov/articles/PMC12315776/
- petBrain 2025 (Alzheimers Res Ther): https://link.springer.com/article/10.1186/s13195-025-01839-y
- Rullmann et al., Multicenter PI-2620 Braak staging (MR-lose Normalisierung): https://www.ncbi.nlm.nih.gov/pmc/articles/PMC8946049/
