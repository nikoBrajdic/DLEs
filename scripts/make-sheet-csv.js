#!/usr/bin/env node
/**
 * Month export (results/YYYYMM.txt) -> simple spreadsheet-style CSV
 * (results/YYYYMM-sheet.csv): daily score per game and person, nothing else.
 *
 * Usage: node scripts/make-sheet-csv.js results/202610.txt [--out file] [--pick last|first]
 */

const fs = require("fs");
const path = require("path");
const { parseExport } = require("./lib/whatsapp-export");
const { extractAll } = require("./lib/extract-results");
const { buildSheet, sheetToCsv } = require("./lib/sheet");

function main(argv) {
  const opts = { pick: "last" };
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--out") opts.out = argv[++i];
    else if (argv[i] === "--pick") opts.pick = argv[++i];
    else if (argv[i].startsWith("--")) throw new Error(`Unknown option ${argv[i]}`);
    else positional.push(argv[i]);
  }
  const input = positional[0];
  if (!input || !["first", "last"].includes(opts.pick)) {
    console.log("Usage: node scripts/make-sheet-csv.js results/YYYYMM.txt [--out file] [--pick last|first]");
    return 1;
  }
  const hint = /(\d{4})(\d{2})(?:\D|$)/.exec(path.basename(input));
  if (!hint) throw new Error("Input file name must contain YYYYMM");
  const text = fs.readFileSync(input, "utf8");
  const parsed = parseExport(text, { monthHint: Number(hint[2]) });
  const { rows } = extractAll(parsed);
  const sheet = buildSheet(rows, `${hint[1]}${hint[2]}`, { pick: opts.pick });
  const out = opts.out || input.replace(/\.txt$/i, "-sheet.csv");
  fs.writeFileSync(out, sheetToCsv(sheet));
  for (const w of sheet.warnings) console.log(`warning: ${w}`);
  console.log(`Wrote ${out}`);
  return 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (err) {
  console.error(err.message);
  process.exitCode = 2;
}
