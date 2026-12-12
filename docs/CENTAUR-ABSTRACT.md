# Entwurf: Conference Abstract EANM 2027 (CenTauR)

Stand 12.12.2026, Entwurf aus den Kennzahlen in `results/m5/` und `docs/CENTAUR-PLAN.md`. Noch zu prüfen: Abgabefrist
und Zeichenlimit der EANM 2027 (Fließtext ohne Titel hier ca. 2 400 Zeichen), Autorenliste, Formulierung der
CT-Aussage, GAAIN-Bedingungen für die Veröffentlichung von Kennzahlen (Datennutzung zitieren).

---

**Title:** MRI-free tau PET quantification on the CenTauR scale in a browser application: validation against the
standard method on the GAAIN reference data

**Aim:** The CenTauR scale (CTR) harmonises tau PET across tracers, but its standard method requires MRI and SPM.
We implemented the CenTauR pipeline in a browser application and validated an MRI route and an MRI-free PET-only route
against the standard method, using the published Level A/B criteria.

**Methods:** GAAIN CenTauR reference data: [¹⁸F]MK-6240 (n = 50) and [¹⁸F]flortaucipir (FTP, n = 100) with T1 MRI
and standard-method SUVRs in five CenTauR ROIs (inferior cerebellar grey matter reference). MRI route: rigid PET–T1
registration, deep-learning segmentation, segmentation-driven nonlinear normalisation, ROI means in subject space.
PET-only route: affine registration (normalised mutual information) to a tracer-specific mean tau-PET template, built
in 5-fold cross-validation without the test subjects, and a Level-B linear link fitted out-of-fold. Endpoints:
slope, intercept and R² in CTR, Bland-Altman, ICC, and agreement of positivity (Meta Temporal ≥ 17.9 CTR),
biological stage and tau group (Cohen's κ); all links applied leave-one-out.

**Results:** The MRI route met Level A for MK-6240 in all ROIs (slope 0.99–1.01, R² ≥ 0.994, SD of differences
2.8–4.3 CTR) and Level B for FTP (R² 0.985–0.996, SD 3.6–6.0 CTR). PET-only met Level B for both tracers (R²
0.934–0.978 MK-6240, 0.964–0.984 FTP; ICC ≥ 0.967; SD 7.5 and 7.8 CTR in Meta Temporal). Positivity agreed in 100 %
(MRI route, both tracers) and in 100 % / 97 % (PET-only, MK-6240 / FTP; κ 1.00 / 0.94); biological stage in 94–97 %
(κ 0.92–0.95). A nonlinear warp driven by PET intensity degraded PET-only results (R² down to 0.81). Repeated runs
were bit-identical; starts misplaced by 15 mm and 8° changed SUVRs by ≤ 0.3 % (MRI route) and ≤ 1.4 % (PET-only). Run times in the browser: ~18 min
(MRI route, incl. segmentation) and ~20 s (PET-only).

**Conclusion:** CenTauR quantification is reproducible in a browser application without installation. Without MRI,
affine registration to a tracer-specific template with a Level-B link preserves the positivity decision in
≥ 97 % of cases (biological stage 94–95 %, tau group 88–93 %), at about twice the measurement spread of the MRI route; values near cut-points should be read with
caution. A CT-based route for PET/CT is implemented and awaits validation with paired tau PET/CT and MRI data.
