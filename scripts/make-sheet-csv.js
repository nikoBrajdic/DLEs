#!/usr/bin/env node
/**
 * Month export (results/YYYYMM.txt) -> simple spreadsheet-style CSV
 * (results/YYYYMM-sheet.csv): daily score per game and person, nothing else.
 *
 * Usage: node scripts/make-sheet-csv.js results/202610.txt [--out file] [--pick last|first]
 */

const fs = require("fs");
const path = require("path");
const { runTranscript } = require("../src/results/report");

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
  const text = fs.readFileSync(input, "utf8");
  const run = runTranscript(text, { fileName: path.basename(input), pick: opts.pick });
  if (!run.yyyymm) throw new Error("Could not determine the month of this export");
  const out = opts.out || input.replace(/\.txt$/i, "-sheet.csv");
  fs.writeFileSync(out, run.sheetCsv);
  for (const w of run.sheetWarnings) console.log(`warning: ${w}`);
  console.log(`Wrote ${out}`);
  return 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (err) {
  console.error(err.message);
  process.exitCode = 2;
}
