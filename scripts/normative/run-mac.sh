#!/usr/bin/env bash
# IXI-Normkarten Kortexdicke: alles in einem Lauf (Mac, Apple Silicon).
#
#   bash run-mac.sh
#
# Schritte (jeder wird übersprungen, wenn schon erledigt; Abbruch mit Ctrl-C und Neustart sind jederzeit möglich):
#   1. Node-Pakete installieren
#   2. IXI-T1 und IXI.xls herunterladen und entpacken (ca. 4,5 GB, Ablage in DATA_DIR)
#   3. Probanden verarbeiten (SHARDS Prozesse parallel)
#   4. Normmodell anpassen
#   5. Ergebnisse in ergebnisse-kortexdicke-ixi.zip packen
#
# Einstellbar über Umgebungsvariablen, z. B.: SHARDS=4 DATA_DIR=/Volumes/Daten/ixi bash run-mac.sh
#   DATA_DIR  Ablage der IXI-Daten            (Standard: ./data/ixi)
#   SHARDS    parallele Prozesse              (Standard: 3; jeder braucht etwa 2–3 GB RAM)
#   THREADS   Threads pro Prozess             (Standard: Kerne / SHARDS)
#   ORT_EP    coreml oder cpu                 (Standard: coreml mit automatischer Prüfung gegen die CPU)
#   LIMIT     nur so viele Probanden je Prozess (zum Ausprobieren, z. B. LIMIT=1)
set -euo pipefail

SELF="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/$(basename "${BASH_SOURCE[0]}")"
# Wurzel des Pakets: erstes Verzeichnis oberhalb dieses Skripts mit package.json
ROOT="$(dirname "$SELF")"
while [ ! -f "$ROOT/package.json" ]; do ROOT="$(dirname "$ROOT")"; [ "$ROOT" = "/" ] && { echo "package.json nicht gefunden"; exit 1; }; done
cd "$ROOT"

DATA_DIR="${DATA_DIR:-$ROOT/data/ixi}"
SHARDS="${SHARDS:-3}"
CORES="$(sysctl -n hw.ncpu 2>/dev/null || nproc)"
THREADS="${THREADS:-$(( CORES / SHARDS > 0 ? CORES / SHARDS : 1 ))}"
export WORK_DIR="${WORK_DIR:-$ROOT/work/thickness-ixi}"
export IXI_DIR="$DATA_DIR/T1"
export IXI_DEMOGRAPHICS="$DATA_DIR/IXI.csv"
LOGS="$WORK_DIR/logs"
IXI_URL="http://biomedic.doc.ic.ac.uk/brain-development/downloads/IXI"

dl_hint() {
  echo "Download von $1 fehlgeschlagen. Bitte von https://brain-development.org/ixi-dataset/ von Hand laden,"
  echo "nach $DATA_DIR legen und das Skript neu starten (ein angefangener Download wird fortgesetzt)."
}
say() { printf '\n\033[1m== %s\033[0m\n' "$*"; }

# Mac nicht einschlafen lassen, solange das Skript läuft
if command -v caffeinate >/dev/null && [ -z "${CAFFEINATED:-}" ]; then
  export CAFFEINATED=1
  exec caffeinate -dims bash "$SELF" "$@"
fi

say "1/5 Node-Pakete"
if ! command -v node >/dev/null; then
  echo "Node.js fehlt. Installieren mit:  brew install node   (oder von https://nodejs.org, Version 22 LTS)"; exit 1
fi
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
[ "$NODE_MAJOR" -ge 20 ] || { echo "Node $NODE_MAJOR ist zu alt, bitte Version 22 oder neuer installieren"; exit 1; }
if [ ! -d node_modules/vitest ] || [ ! -d node_modules/onnxruntime-node ] || [ ! -d node_modules/xlsx ]; then
  npm ci --no-audit --no-fund
  # nur für diesen Lauf, nicht Teil der App
  npm install --no-save --no-audit --no-fund onnxruntime-node@1.31.1 xlsx@0.18.5
fi

say "2/5 IXI-Daten nach $DATA_DIR"
mkdir -p "$DATA_DIR" "$IXI_DIR"
if [ ! -f "$DATA_DIR/T1.extracted" ]; then
  if [ ! -f "$DATA_DIR/IXI-T1.tar.done" ]; then
    curl -fL -C - --retry 5 -o "$DATA_DIR/IXI-T1.tar" "$IXI_URL/IXI-T1.tar" || { dl_hint IXI-T1.tar; exit 1; }
    touch "$DATA_DIR/IXI-T1.tar.done"
  fi
  tar -xf "$DATA_DIR/IXI-T1.tar" -C "$IXI_DIR"
  touch "$DATA_DIR/T1.extracted"
fi
echo "$(ls "$IXI_DIR" | grep -cE 'T1\.nii' || true) T1-Datensätze"
if [ ! -f "$IXI_DEMOGRAPHICS" ]; then
  [ -f "$DATA_DIR/IXI.xls" ] || curl -fL --retry 5 -o "$DATA_DIR/IXI.xls" "$IXI_URL/IXI.xls" || { dl_hint IXI.xls; exit 1; }
  node scripts/normative/xls-to-csv.mjs "$DATA_DIR/IXI.xls" "$IXI_DEMOGRAPHICS"
fi

say "3/5 Probanden verarbeiten: $SHARDS Prozesse × $THREADS Threads (Logs: $LOGS)"
mkdir -p "$LOGS"
pids=""
trap 'kill $pids 2>/dev/null; exit 130' INT TERM
for k in $(seq 1 "$SHARDS"); do
  SHARD="$k/$SHARDS" THREADS="$THREADS" npx vitest run --config scripts/normative/vitest.config.ts process \
    > "$LOGS/process-$k.log" 2>&1 &
  pids="$pids $!"
  sleep 20 # Starts versetzen, damit die Backend-Prüfung nicht gleichzeitig läuft
done
# Fortschritt alle 5 Minuten
alive() { for p in $pids; do kill -0 "$p" 2>/dev/null && return 0; done; return 1; }
while alive; do
  n=$(ls "$WORK_DIR/subjects" 2>/dev/null | grep -c '\.json$' || true)
  echo "$(date +%H:%M)  fertig: $n Probanden  (Details: tail -f $LOGS/process-1.log)"
  sleep 300
done
fail=0
for p in $pids; do wait "$p" || fail=1; done
trap - INT TERM
n=$(ls "$WORK_DIR/subjects" | grep -c '\.json$' || true)
echo "fertig: $n Probanden"
if [ -s "$WORK_DIR/errors.log" ]; then echo "Fehler bei einzelnen Probanden (siehe $WORK_DIR/errors.log):"; tail -5 "$WORK_DIR/errors.log"; fi
[ "$fail" = 0 ] || { echo "Ein Prozess ist abgebrochen, siehe $LOGS. Das Skript kann einfach neu gestartet werden."; exit 1; }
[ -n "${LIMIT:-}" ] && { echo "LIMIT gesetzt: Probelauf beendet. Für den vollen Lauf ohne LIMIT neu starten."; exit 0; }

say "4/5 Normmodell anpassen"
npx vitest run --config scripts/normative/vitest.config.ts fit 2>&1 | tee "$LOGS/fit.log"

say "5/5 Ergebnisse packen"
OUT="$ROOT/ergebnisse-kortexdicke-ixi.zip"
rm -f "$OUT"
STAGE="$WORK_DIR/zip"
rm -rf "$STAGE"; mkdir -p "$STAGE/subjects"
cp -R public/normative/thickness-ixi "$STAGE/"
cp "$WORK_DIR/fit-report.md" "$STAGE/"
cp "$WORK_DIR"/subjects/*.json "$STAGE/subjects/"   # regionale Werte + QC je Proband, keine Bilddaten
cp "$LOGS"/*.log "$STAGE/" 2>/dev/null || true
[ -f "$WORK_DIR/errors.log" ] && cp "$WORK_DIR/errors.log" "$STAGE/"
[ -f "$WORK_DIR/skipped.txt" ] && cp "$WORK_DIR/skipped.txt" "$STAGE/"
(cd "$STAGE" && zip -qr "$OUT" .)
rm -rf "$STAGE"
say "Fertig: $OUT ($(du -h "$OUT" | cut -f1)) – diese Datei bitte hochladen."
