// Convert the IXI demographics sheet (IXI.xls) to CSV: node xls-to-csv.mjs IXI.xls IXI.csv
// Needs the SheetJS package (installed by run-mac.sh with `npm install --no-save xlsx`).
import { writeFileSync } from "node:fs";
import XLSX from "xlsx";

const [src, dst] = process.argv.slice(2);
if (!src || !dst) throw new Error("usage: node xls-to-csv.mjs IXI.xls IXI.csv");
const wb = XLSX.readFile(src);
const sheet = wb.Sheets[wb.SheetNames[0]];
const rows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, blankrows: false });
// header names reduced to their first word: "SEX_ID (1=m, 2=f)" → "SEX_ID"
rows[0] = rows[0].map((h) => String(h).trim().split(/[\s(]/)[0]);
const cell = (v) => (v === undefined || v === null ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
const csv = rows.map((r) => Array.from({ length: rows[0].length }, (_, i) => cell(r[i])).join(",")).join("\n") + "\n";
writeFileSync(dst, csv);
console.log(`${dst}: ${rows.length - 1} Zeilen, Spalten: ${rows[0].join(", ")}`);
