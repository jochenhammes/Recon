# Normkarten Kortexdicke (IXI) erzeugen

Die Skripte schicken alle IXI-T1-Datensätze durch dieselbe Pipeline wie die App:

1. Segmentierung mit FastSurferVINN.
2. Laplace-/Euler-Dicke.
3. Normalisierung auf MNI152 2009c (2 mm).
4. Normierte Glättung mit FWHM 8 mm.

Danach wird pro Voxel und pro DKT-Region ein Normmodell angepasst:

- Mittelwert = β0 + β1·a + β2·a² + β3·weiblich + β4·[3 T], mit a = (Alter − 50)/10.
- Die SD hängt linear vom Alter ab.

Das Ergebnis landet in `public/normative/thickness-ixi/`. Die App lädt es von dort.

## Kurzfassung: ein Skript

```sh
bash scripts/normative/run-mac.sh
```

Das Skript erledigt alles, was unten beschrieben ist: Pakete installieren, IXI laden und umwandeln, verarbeiten, anpassen. Am Ende steht `ergebnisse-kortexdicke-ixi.zip` im Hauptverzeichnis. Es kann nach einem Abbruch einfach neu gestartet werden. Einstellungen stehen im Kopf des Skripts.

Die folgenden Abschnitte beschreiben die Einzelschritte.

## Voraussetzungen (Mac mit Apple Silicon)

1. Node.js 22 oder neuer installieren, z. B. mit `brew install node`.
2. Repository auschecken und Abhängigkeiten installieren:
   ```sh
   git checkout cortical-thickness
   npm ci
   npm install --no-save onnxruntime-node
   ```
   `--no-save` bewirkt, dass `onnxruntime-node` nicht in `package.json` landet. Die App selbst braucht nur `onnxruntime-web`.
3. IXI-Daten herunterladen, z. B. nach `~/ixi`. Quelle: <https://brain-development.org/ixi-dataset/>, Lizenz CC BY-SA 3.0.
   - **T1 images** (`IXI-T1.tar`, ca. 4,5 GB). Entpacken mit:
     ```sh
     mkdir -p ~/ixi/T1 && tar -xf IXI-T1.tar -C ~/ixi/T1
     ```
   - **Demographic information** (`IXI.xls`). In Numbers oder Excel öffnen und als CSV exportieren, z. B. nach `~/ixi/IXI.csv`.
     - Die Spalten `IXI_ID`, `SEX_ID` und `AGE` müssen erhalten bleiben.
     - Semikolon oder Komma als Trenner und Dezimalkomma werden erkannt.

Bilddaten kommen nicht ins Repository. `data/` und `work/` sind in `.gitignore` eingetragen.

## Stufe 1: Probanden verarbeiten

Zuerst ein Probelauf mit 3 Probanden:

```sh
export IXI_DIR=~/ixi/T1
export IXI_DEMOGRAPHICS=~/ixi/IXI.csv
LIMIT=3 npx vitest run --config scripts/normative/vitest.config.ts process
```

Die Ausgabe zeigt vor allem das Backend und den Zeitbedarf:

- **Backend:** `ORT_EP` ist auf dem Mac standardmäßig `coreml`. Das Skript vergleicht CoreML zuerst mit der CPU. Stimmen weniger als 99,9 % der Voxel überein, fällt es automatisch auf die CPU zurück. Mit `ORT_EP=cpu` lässt sich die CPU erzwingen.
- **Zeit pro Proband:** Die Ausgabe zeigt Segmentierung, Dicke und Normalisierung getrennt und rechnet daraus die Restzeit hoch.

Danach der volle Lauf. Fertige Probanden werden übersprungen, deshalb kann man jederzeit abbrechen (Ctrl-C) und neu starten.

```sh
npx vitest run --config scripts/normative/vitest.config.ts process
```

**Parallel:** Ein Prozess braucht etwa 2–3 GB RAM. Mit 24 GB passen 3 Prozesse in getrennten Terminals. `THREADS` teilt die Kerne auf.

```sh
SHARD=1/3 THREADS=3 npx vitest run --config scripts/normative/vitest.config.ts process
SHARD=2/3 THREADS=3 npx vitest run --config scripts/normative/vitest.config.ts process
SHARD=3/3 THREADS=3 npx vitest run --config scripts/normative/vitest.config.ts process
```

Je Proband entstehen in `work/thickness-ixi/subjects/` zwei Dateien:

- `<id>.json`: regionale Werte, QC-Werte und Laufzeiten;
- `<id>.mni.bin.gz`: Dicke im MNI-Raum.

Fehler werden in `work/thickness-ixi/errors.log` gesammelt. Beim nächsten Start werden die betroffenen Probanden erneut versucht.

Weitere Variablen:

| Variable | Bedeutung | Standard |
|---|---|---|
| `WORK_DIR` | Zwischenergebnisse | `work/thickness-ixi` |
| `ORT_EP` | `coreml` oder `cpu` | `coreml` auf dem Mac |
| `THREADS` | Threads pro Prozess | alle Kerne |
| `BATCH` | Schichten pro Inferenzaufruf | 4 |
| `SHARD` | `k/n`: jeder n-te Proband ab k | – |
| `LIMIT` | höchstens so viele Probanden | – |
| `SUBJECTS_CSV` | statt IXI: eigene Liste mit `id,path,age,sex,field` | – |

## Stufe 2: Normmodell anpassen

```sh
npx vitest run --config scripts/normative/vitest.config.ts fit
```

Das dauert wenige Minuten. Der Bericht `work/thickness-ixi/fit-report.md` enthält:

- **Ausschlüsse:**
  - Ausreißer > 4 MAD bei der altersbereinigten globalen Dicke, dem Kortexvolumen oder der Normalisierungsgüte;
  - mehr als 1 % gefaltete Voxel im Warp (Grenze mit `FOLD_MAX=0.02` usw. änderbar). Faltungen treten vor allem bei HH (3 T)
    und IOP auf; der Bericht zeigt deshalb auch, wie gut die nur deswegen ausgeschlossenen Kontrollen zum Modell passen
    (z-Werte nach Faltungsanteil gestaffelt). Liegen sie nahe 0/1, kann die Grenze gelockert werden. Nur die Anpassung
    wird wiederholt, die Verarbeitung nicht.
  - Mit `EXCLUDE=IXI012-HH-1211,…` lassen sich Probanden von Hand ausschließen.
- **Hold-out-Prüfung:** Jeder 10. Proband wird mit einem Modell aus den übrigen bewertet. Erwartet werden z-Werte mit einem Mittelwert ≈ 0 und einer SD ≈ 1. Der Abstand stellt sich mit `HOLDOUT` ein.
- **Kennzahlen:** globale Dicke nach Alter, Geschlecht und Feldstärke.

Ausgabe in `public/normative/thickness-ixi/`:

- `beta0…beta4`, `sd_intercept`, `sd_slope`, `sd_pooled`, `n`, `cortex_frequency` als `.nii.gz`;
- `model.json` mit Regionen, globalen Werten, Kovariatenbereich und Prüfwerten;
- `NOTICE.txt` mit der Namensnennung IXI und CC BY-SA 3.0.

## Ergebnis übernehmen

Die Karten sind abgeleitete, über Probanden gemittelte Modellparameter und enthalten keine Bilddaten einzelner Personen. Sie dürfen nach CC BY-SA 3.0 mit Namensnennung weitergegeben werden.

```sh
git add public/normative/thickness-ixi
git commit -m "IXI-Normkarten Kortexdicke"
git push
```

Bitte auch `work/thickness-ixi/fit-report.md` mitschicken, z. B. in den Chat kopieren. `work/` selbst bleibt lokal.
