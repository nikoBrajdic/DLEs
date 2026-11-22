#!/usr/bin/env node
/**
 * Convert a WhatsApp month export (results/YYYYMM.txt) into a CSV with one row
 * per person per game result, plus a log of everything that could not be parsed.
 *
 * Usage: node scripts/parse-whatsapp-results.js results/202611.txt [options]
 */

const fs = require("fs");
const path = require("path");
const { runTranscript, toCsv, buildSummary, CSV_COLUMNS } = require("../src/results/report");

function parseArgs(argv) {
  const opts = { aliases: {}, bom: false };
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--out") opts.out = argv[++i];
    else if (a === "--log") opts.log = argv[++i];
    else if (a === "--you") opts.you = argv[++i];
    else if (a === "--bom") opts.bom = true;
    else if (a === "--quiet") opts.quiet = true;
    else if (a === "--alias") {
      const [from, ...to] = (argv[++i] || "").split("=");
      if (!from || !to.length) throw new Error("--alias expects 'Exported Name=Short Name'");
      opts.aliases[from] = to.join("=");
    } else if (a === "-h" || a === "--help") opts.help = true;
    else if (a.startsWith("--")) throw new Error(`Unknown option ${a}`);
    else positional.push(a);
  }
  opts.input = positional[0];
  return opts;
}

const USAGE = `Usage: node scripts/parse-whatsapp-results.js <results/YYYYMM.txt> [options]

  --out <file>     CSV path (default: input with .csv)
  --log <file>     unparsed/summary log (default: input with .unparsed.log)
  --you <name>     person name for the exporter's own "You" lines (default: Niko Brajdić)
  --alias A=B      rename a sender (repeatable)
  --bom            write a UTF-8 BOM (helps Excel with emoji/diacritics)
  --quiet          do not print the summary`;

function main(argv) {
  const opts = parseArgs(argv);
  if (opts.help || !opts.input) {
    console.log(USAGE);
    return opts.help ? 0 : 1;
  }
  const base = opts.input.replace(/\.txt$/i, "");
  const csvPath = opts.out || `${base}.csv`;
  const logPath = opts.log || `${base}.unparsed.log`;

  const text = fs.readFileSync(opts.input, "utf8");
  const result = runTranscript(text, {
    fileName: path.basename(opts.input),
    you: opts.you,
    aliases: opts.aliases,
    bom: opts.bom,
  });

  fs.writeFileSync(csvPath, result.detailedCsv);
  fs.writeFileSync(logPath, result.unparsedLog);
  if (!opts.quiet) console.log(result.summary);
  console.log(`\nWrote ${result.rows.length} rows to ${csvPath}`);
  console.log(`Wrote ${result.unparsed.length} unparsed fragments + summary to ${logPath}`);
  return 0;
}

if (require.main === module) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (err) {
    console.error(err.message);
    process.exitCode = 2;
  }
}

module.exports = { toCsv, buildSummary, CSV_COLUMNS };
