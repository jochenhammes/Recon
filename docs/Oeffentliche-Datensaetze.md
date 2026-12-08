# Öffentliche PET- und SPECT-Datensätze für Recon Studio

Stand der Recherche: Dezember 2026. Zugangsbedingungen, Lizenzen und Fallzahlen ändern sich. Vor der Nutzung bitte die
jeweilige Quellseite prüfen. Mit „ungeprüft“ markierte Angaben stammen aus Sekundärquellen.

## 1. Überblick nach Themen

| Thema | Datensatz | Tracer / Modalität | Umfang | Zugang | Passende Recon-Funktion |
|---|---|---|---|---|---|
| **Onkologie, Ganzkörper** | autoPET / FDG-PET-CT-Lesions (TCIA, Tübingen) | ¹⁸F-FDG PET/CT | 1.014 Studien, 900 Patienten (Melanom, Lymphom, NSCLC, Negativkontrollen), Läsionsmasken | TCIA, *Restricted License Agreement*; NIfTI-Version über autoPET | Läsionen, TMTV/TLG, PERCIST, CT-Organsegmentierung, Dice gegen Referenzmaske |
| **Prostata, PSMA** | autoPET III/IV PSMA-Kohorte (LMU, TCIA / FDAT Tübingen) | ⁶⁸Ga-PSMA-11, ¹⁸F-PSMA PET/CT | 597 Studien, 378 Patienten, alle PSMA-positiven Läsionen segmentiert; v3 (2026) mit QIBA-konformer SUV-Berechnung | TCIA bzw. FDAT | PSMA-TV, TL-PSMA, Schwelle SUV 3, Ausschluss physiologischer Anreicherung |
| **Prostata, vor Lu-PSMA-Therapie** | DEEP-PSMA (Zenodo 15281784) | PSMA **und** FDG PET/CT je Patient | 100 Patienten vor ¹⁷⁷Lu-PSMA, Prognose-Endpunkte | Zenodo, laut Mirror CC BY-NC 4.0 (ungeprüft) | PSMA/FDG-Diskordanz: zwei PETs auf eine CT registrieren, Läsionsvergleich |
| **Kopf-Hals** | HECKTOR 2025 | FDG PET/CT | ca. 1.123 Studien aus 10 Zentren, Tumor- und Lymphknotenmasken | Grand-Challenge, Registrierung | Segmentierung, SUV-Kennzahlen, Radiomics-ähnliche Auswertung mit klinischen Daten |
| **Kopf-Hals** | HN-PET-CT, Head-Neck-PET-CT (TCIA) | FDG PET/CT, z. T. RTSTRUCT/RTDOSE | prä/post Therapie | TCIA, öffentlich | Therapieverlauf (Follow-up-Workflow) |
| **Lunge** | ACRIN-NSCLC-FDG-PET (ACRIN 6668), Lung-PET-CT-Dx, RIDER Lung PET-CT (TCIA) | FDG PET/CT | 46 bzw. ca. 355 Patienten; RIDER mit Test-Retest | TCIA | Läsionen, Verlauf; RIDER für Reproduzierbarkeit von SUVmax/SUVpeak |
| **Weichteilsarkom** | Soft-tissue-Sarcoma (TCIA) | FDG PET/CT, MRT, RTSTRUCT | 51 Patienten | TCIA, öffentlich | Multimodale Registrierung PET–MRT |
| **Mamma** | QIN-Breast (TCIA) | FDG PET/CT, MRT | ca. 60 Patienten, Therapieverlauf | TCIA, z. T. eingeschränkt | Verlauf, Registrierung |
| **Ganzkörper, Gesunde** | uEXPLORER-Kollektiv UC Davis (TCIA) | Total-Body-PET/CT (bisher nur CT, dynamisches PET angekündigt) | 30 Gesunde | eingeschränkt (NCTN) | CT-Organsegmentierung; später Kinetik |
| **Therapie-Dosimetrie** | SNMMI Lu-177 Dosimetry Challenge (Deep Blue, U Michigan) | ¹⁷⁷Lu-DOTATATE SPECT/CT, 4 Zeitpunkte; zusätzlich Rohprojektionen und µ-Karten | 2 Patienten (+ Phantome) | offen, DOI 10.7302/0n8e-rz46 und 10.7302/ctcw-6s13 | **Dosimetrie-Modul komplett**, SPECT-Rekonstruktion (OSEM) aus Projektionen |
| **Therapie-Dosimetrie** | SlicerSPECTRecon-Tutorial (Zenodo 14172228) | ¹⁷⁷Lu-PSMA-617 SPECT-Projektionen + CT, SIMIND-Simulation | 1 Patient | offen | SPECT-Rekonstruktion aus Rohdaten |
| **Kalibrierung** | Lu-177-Phantome, 13 SPECT/CT-Systeme in 8 belgischen Kliniken (Zenodo 17897044) | ¹⁷⁷Lu-Phantom-SPECT/CT | 13 Systeme | offen | Kalibrierfaktor aus Phantom, Recovery-Koeffizienten |
| **Kardiologie** | Myocardial perfusion SPECT (PhysioNet, DOI 10.13026/ce2z-dw74) | Ruhe-MPS SPECT | 83 Patienten, z. T. Segmentierungsmasken; DICOM und NIfTI | offen, ODbL 1.0; auch S3 ohne AWS-Konto | VOI/Label-Analyse; Recon hat keine Polarkarte |
| **Skelett** | BS-80K (West China Hospital) | Planare Knochenszintigrafie (anterior/posterior) | 82.544 Bilder, 3.247 Patienten, Bounding-Boxes | Google-Drive-Link im Paper, Lizenz unklar | nur eingeschränkt: Recon ist auf 3D-Volumen ausgelegt |
| **Skelett** | Knochenszintigrafie Mammakarzinom, IICS-UNA Paraguay (Zenodo) | planar | 582 Bilder, 291 Patientinnen | offen | wie oben |
| **Schilddrüse** | Thyroid scan dataset Paraguay (Zenodo 13900964) | Tc-99m planar (ant., RAO, LAO) | 641 Bilder, 235 Patienten, 16 Diagnoseklassen | offen | wie oben |
| **Neuro, Demenz** | ADNI | Amyloid (PiB, Florbetapir, Florbetaben), Tau (Flortaucipir), FDG; MRT | tausende Probanden, longitudinal | LONI IDA, Antrag/Datennutzungsvereinbarung | MNI-Normalisierung, SUVR, **Centiloid**, Z-Karten (IMCALC) |
| **Neuro, Demenz** | OASIS-3 (WashU) | PiB, AV45, AV1451 (451 Tau-Sitzungen), FDG; MRT | 1.098 Probanden | NITRC-IR/XNAT, Registrierung | Centiloid gegen mitgelieferte CL-Werte validieren |
| **Neuro, Demenz** | GAAIN Centiloid-Referenzdaten | PiB, Florbetaben, Florbetapir, Flutemetamol, NAV4694 + MRT | Kalibrierkohorten | offen (bereits für Recon genutzt) | Level-1-Replikation, Kalibrierung |
| **Neuro, Parkinson** | PPMI | ¹²³I-FP-CIT (DaTSCAN) SPECT, z. T. ¹⁸F-AV133 PET; MRT | >1.000 Probanden, longitudinal | ppmi-info.org, Datennutzungsvereinbarung | FP-CIT-Vorlage, SBR Striatum/Putamen/Caudatus |
| **Neuro, Physiologie** | Monash vis-fPET-fMRI, Monash rsPET-MR (OpenNeuro) | dynamisches FDG-PET/MR simultan, Listmode | 10 bzw. 27 Gesunde | offen (BIDS) | Kinetik (Patlak), Bewegungskorrektur |
| **Neuro, Normalkollektiv** | CERMEP-IDB-MRXFDG | FDG PET, T1, FLAIR, CT | 37 Gesunde | auf Anfrage | Normalkollektiv für Z-Karten |
| **Neuro, Rezeptoren** | OpenNeuro / OpenNeuroPET (PET-BIDS) | diverse ¹¹C/¹⁸F-Tracer, dynamisch, teils mit arteriellem Blut | heterogen | offen | Kinetik (SRTM, Patlak); Blutdaten werden von Recon derzeit nicht genutzt |

Sammelplattformen zum eigenen Suchen:
- **TCIA** (cancerimagingarchive.net): Filter „Modality = PT“ bzw. „NM“.
- **NCI Imaging Data Commons (IDC)**: alle TCIA-Daten plus Metadaten in BigQuery bzw. mit dem Python-Paket `idc-index`;
  PET-Serien lassen sich per `Modality = 'PT'` filtern und gezielt herunterladen.
- **Grand-Challenge** (autoPET, HECKTOR, DEEP-PSMA), **Zenodo**, **PhysioNet**, **OpenNeuro**.

Lücken: Öffentliche **Ganzkörper-SPECT/CT** (z. B. Knochen-SPECT, Lu-PSMA-Post-Therapie in größerer Zahl), **Herz-PET**
und **dynamisches Ganzkörper-PET** sind kaum frei verfügbar. Für Dosimetrie gibt es im Wesentlichen nur die
Lu-177-Challenge-Daten und Phantome.

## 2. Welche Metadaten es gibt

### 2.1 Bild-Metadaten (DICOM)

Für die Quantifizierung in Recon entscheidend; nur in DICOM vollständig vorhanden:

| Inhalt | DICOM-Element | Wofür |
|---|---|---|
| Körpergewicht | PatientWeight (0010,1030) | SUVbw |
| Größe, Geschlecht | PatientSize, PatientSex | SUVlbm/SUL (PERCIST) |
| Tracer, Nuklid | RadiopharmaceuticalInformationSequence: Radiopharmaceutical, RadionuclideCodeSequence | Vorlagenwahl, Halbwertszeit |
| Injizierte Aktivität und Zeit | RadionuclideTotalDose, RadiopharmaceuticalStartTime/-DateTime | SUV, Dosimetrie |
| Halbwertszeit, Zerfallskorrektur | RadionuclideHalfLife, DecayCorrection, DecayFactor | SUV, Zeitpunkte |
| Einheiten | Units (z. B. BQML, CNTS) | Bq/ml-Prüfung; CNTS braucht Kalibrierfaktor |
| Korrekturen, Rekonstruktion | CorrectedImage, ReconstructionMethod, Iterationen/Subsets, Filter | Vergleichbarkeit über Zentren |
| Aufnahmezeit, Frames | AcquisitionTime, FrameReferenceTime, ActualFrameDuration | dynamisches PET, Dosimetrie-Zeitachse |
| Geometrie | FrameOfReferenceUID, ImagePositionPatient | automatische Zuordnung PET↔CT |
| SPECT (NM) | EnergyWindowInformationSequence, DetectorInformationSequence, Kollimator, RotationInformationSequence | Rekonstruktion aus Projektionen |
| Segmentierungen | RTSTRUCT, DICOM-SEG | Referenzmasken (Dice) |

Achtung: Bei anonymisierten Daten fehlen manchmal Gewicht, Uhrzeiten oder Datum (Datumsverschiebung). TCIA verschiebt
Daten, erhält aber die Zeitabstände. NIfTI-Versionen (z. B. autoPET-NIfTI mit `SUV.nii.gz`, `CTres.nii.gz`,
`SEG.nii.gz`) enthalten oft schon SUV-Werte; die Umrechnungsgrundlagen gehen dabei verloren.

### 2.2 PET-BIDS (OpenNeuro, Neuro-Studien)

JSON-Sidecar zu jedem `_pet.nii.gz`: TracerName, TracerRadionuclide, InjectedRadioactivity (+Einheit), InjectedMass,
SpecificRadioactivity, ModeOfAdministration, TimeZero, ScanStart, InjectionStart, FrameTimesStart, FrameDuration,
ReconMethodName, AttenuationCorrection, ImageDecayCorrected. Blutdaten als `_blood.tsv/.json` (Recording `autosampler`
oder `manual`: Vollblut, Plasma, Metabolitenfraktion). Recon liest BIDS-JSON bereits für 4D-NIfTI (Frame-Zeiten).

### 2.3 Klinische und studienbezogene Metadaten

| Datensatz | Klinische Daten |
|---|---|
| autoPET FDG | Diagnose (Melanom, Lymphom, NSCLC, negativ), Alter, Geschlecht; CSV unter CC BY 4.0 |
| autoPET PSMA | Tracer, Alter, z. T. PSA (in v3 genauer prüfen) |
| DEEP-PSMA | gepaarte PSMA/FDG-Läsionsmasken, Prognose-Endpunkte nach Lu-PSMA (Details ungeprüft) |
| HECKTOR 2025 | Alter, Geschlecht, TNM, HPV-Status, Therapie, Zentrum, rezidivfreies Überleben mit Zensur |
| ACRIN 6668 / QIN | Studienprotokoll, Zeitpunkte vor/nach Therapie, Outcome (je nach Sammlung) |
| SNMMI Lu-177 | Aktivität, Aufnahmezeitpunkte, Kamera, Kalibrier- und Phantomdaten (Readme 2021 korrigiert) |
| PhysioNet MPS | Alter, Geschlecht, Masken für ausgewählte Fälle |
| BS-80K, Schilddrüse | Diagnosen- bzw. Bounding-Box-Labels |
| ADNI | Diagnose (CN/MCI/AD), MMSE, CDR, ADAS-Cog, APOE, Liquor/Plasma, fertige SUVR- und Centiloid-Tabellen |
| OASIS-3 | CDR, Kognition, Centiloid je Tracer, PUP-Auswertungen, FreeSurfer |
| PPMI | UPDRS, Hoehn & Yahr, Genetik, zentral berechnete SBR-Werte (Caudatus, Putamen) |

Die mitgelieferten Auswertungen (ADNI/OASIS-Centiloid, PPMI-SBR, autoPET-Masken, HECKTOR-Masken) eignen sich als
**Referenz zur Validierung** der Recon-Pipelines.

## 3. Vorschläge für Auswertungen mit Recon Studio

1. **Centiloid-Validierung an OASIS-3 oder ADNI**: Recon-Centiloid (MRT-Pipeline) gegen die mitgelieferten CL-Werte
   (Bland-Altman); auch für Florbetapir/AV45, das bisher nicht kalibriert ist.
2. **DaTSCAN an PPMI**: SBR aus Recon-Atlas gegen zentrale PPMI-SBR; Trennschärfe Parkinson gegen Kontrollen.
3. **Tumorlast an autoPET**: TMTV/TL-PSMA mit Recon-Schwellen gegen die manuellen Masken (Dice, Volumenfehler); Nutzen des
   automatischen Organ-Ausschlusses messen.
4. **PSMA-FDG-Diskordanz an DEEP-PSMA**: beide PETs pro Patient, Läsionen vergleichen.
5. **Dosimetrie an den SNMMI-Lu-177-Daten**: Organ- und Tumordosen mit den publizierten Ergebnissen der Challenge
   (Uribe et al., J Nucl Med 2021; 62 Suppl 3: 36S–47S) vergleichen; zusätzlich Rekonstruktion aus den Rohprojektionen.
6. **Test-Retest an RIDER Lung PET-CT**: Wiederholbarkeit von SUVmax, SUVpeak, MTV.
7. **Kinetik an Monash-FDG-PET/MR**: Patlak mit Bildreferenz.

Hinweise: Datennutzungsvereinbarungen (TCIA restricted, ADNI, PPMI) verbieten meist Weitergabe und verlangen Zitate bzw.
Danksagungen. Daten in Recon bleiben im Browser, das passt zu diesen Auflagen.

## 4. Quellen

- autoPET / FDG-PET-CT-Lesions: https://autopet.grand-challenge.org/Dataset, https://wiki.cancerimagingarchive.net/x/vgGcBw, https://autopet-ii.grand-challenge.org/dataset
- autoPET PSMA (FDAT Tübingen, v3): https://fdat.uni-tuebingen.de/records/g27kx-86t35
- DEEP-PSMA: https://deep-psma.grand-challenge.org/, https://zenodo.org/records/15281784, https://huggingface.co/datasets/YongchengYAO/DEEP-PSMA-Lite
- HECKTOR 2025: https://hecktor25.grand-challenge.org/dataset/, https://arxiv.org/abs/2509.00367v1
- TCIA-Sammlungen: https://wiki.cancerimagingarchive.net/x/N4REAQ, https://wiki.cancerimagingarchive.net/x/M4REAQ, https://arxiv.org/pdf/2310.14897v2.pdf
- uEXPLORER-Kollektiv: https://wiki.cancerimagingarchive.net/x/mAFdC
- NCI IDC: https://datacommons.cancer.gov/repository/imaging-data-commons, https://docs.cloud.google.com/healthcare-api/docs/resources/public-datasets/idc
- SNMMI Lu-177 Challenge: https://deepblue.lib.umich.edu/data/concern/data_sets/dn39x173n, https://deepblue.lib.umich.edu/data/concern/data_sets/xp68kg44x, https://jnm.snmjournals.org/content/62/Supplement_3/36S
- Lu-177 SPECT (Zenodo): https://zenodo.org/records/14172228, https://zenodo.org/records/17897044, https://zenodo.org/records/17680076
- PhysioNet MPS: https://physionet.org/content/myocardial-perfusion-spect/1.0.0/
- BS-80K: https://www.pubmed.gov/36334360/; Paraguay Knochen: https://doaj.org/article/18c26773961a4a0981e3629926aeab52
- Schilddrüse: https://zenodo.org/records/13900964
- ADNI: https://adni.loni.usc.edu/quick-start-guide-asset/pet.html; OASIS-3: https://sites.wustl.edu/oasisbrains/?p=316
- PPMI: https://www.ppmi-info.org, https://pmc.ncbi.nlm.nih.gov/articles/PMC7257254
- PET-BIDS: https://bids-specification.readthedocs.io/en/latest/modality-specific-files/positron-emission-tomography.html, https://www.nature.com/articles/s41597-022-01164-1
- Monash / CERMEP: https://pmc.ncbi.nlm.nih.gov/articles/PMC8446124, https://pmc.ncbi.nlm.nih.gov/articles/PMC8520012/, https://www.doi.org/10.1038/s41597-020-00699-5
