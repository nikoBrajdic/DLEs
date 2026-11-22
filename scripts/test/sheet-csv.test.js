const test = require("node:test");
const assert = require("node:assert/strict");

const { parseExport } = require("../../src/results/whatsapp-export");
const { extractAll } = require("../../src/results/extract-results");
const { buildSheet, sheetToCsv } = require("../../src/results/sheet");
const { compare } = require("../compare-sheet-csv");
const { runTranscript } = require("../../src/results/report");

const CHAT = [
  "[10/1/26, 9:00:00 AM] Filip Kovačić: Centumth Oct 1, 2026 - Topic",
  "🎯 97 | 🟠 20 | ❌ | ❌ | ❌",
  "Total: 117/490 🥉",
  "https://www.centumth.com",
  "[10/1/26, 9:01:00 AM] Ona Neka Iva 🤍 Moškov, Žena S Kojom Živim: Majority #1",
  "⭐☆☆☆⭐",
  "2/5 majorities · 69% crowd sync",
  "[10/1/26, 9:02:00 AM] Ona Neka Iva 🤍 Moškov, Žena S Kojom Živim: TimeGuessr #1 — 3,000/50,000",
  "",
  "1⃣ 🏆600 - 📅1y - 🌍1.0km",
  "2⃣ 🏆600 - 📅1y - 🌍1.0km",
  "3⃣ 🏆600 - 📅1y - 🌍1.0km",
  "4⃣ 🏆600 - 📅1y - 🌍1.0km",
  "5⃣ 🏆600 - 📅1y - 🌍1.0km",
  "[10/2/26, 9:00:00 AM] You: ❌ | ❌ | ❌ | ❌ | 🟠 13 - 13/490",
  "[10/2/26, 9:05:00 AM] You: ❌ | ❌ | ❌ | ❌ | 🟡 21 - 21/490",
].join("\n");

function sheet(text = CHAT, ym = "202610") {
  const parsed = parseExport(text, { monthHint: Number(ym.slice(4)) });
  return buildSheet(extractAll(parsed).rows, ym);
}

test("sheet: two header rows, one row per day, people in sheet order, no Dokle columns without Dokle", () => {
  const csv = sheetToCsv(sheet()).split("\n");
  assert.equal(csv[0], ",centumth,,,,majority,,,,size it up,,,,maptap,,,,Timeguessr,");
  assert.equal(csv[1], ",Filip,Karla,Iva,Niko,Filip,Karla,Iva,Niko,Filip,Karla,Iva,Niko,Filip,Karla,Iva,Niko,F+K,N+I");
  assert.equal(csv[2], "1,117,,,,,,69,,,,,,,,,,,3000");
  assert.equal(csv.length, 31 + 2 + 1);
});

test("sheet: Majority records crowd sync, repeated posts use the last one", () => {
  const s = sheet();
  const niko = s.columns.findIndex((c) => c.game === "centumth" && c.name === "Niko");
  assert.equal(s.table[1].values[niko], 21);
  assert.equal(s.warnings.length, 1);
});

test("sheet: Dokle adds km and destination city columns when present", () => {
  const text = [
    "[11/3/26, 9:00:00 AM] Karla Čižmešija: Dokle? #14 · 600 km",
    "📍 Vukovar → Otočac",
    "🏆 Dalje od 70 % igrača",
    "",
    "🚌 🚲 🚶 🚶",
  ].join("\n");
  const s = sheet(text, "202611");
  const csv = sheetToCsv(s).split("\n");
  assert.match(csv[0], /,Dokle,/);
  assert.match(csv[1], /,Karla,Karla - grad,Iva,/);
  assert.match(csv[4], /^3,.*,600,otočac,,,/);
});

test("compare: matches, differences and 0-vs-blank are told apart; extra columns are ignored", () => {
  const generated = sheetToCsv(sheet());
  const reference = [
    ",running,1,2",
    ",,centumth,,,,majority,,,,size it up,,,,maptap,,,,Timeguessr,,,notes",
    ",,Filip,Karla,Iva,Niko,Filip,Karla,Iva,Niko,Filip,Karla,Iva,Niko,Filip,Karla,Iva,Niko,F+K,N+I,,,Centumth",
    ",1,117,0,,,,,69,,,,,,,,,,,\"3,000\",,1,Filip",
    ",2,,,,22,,,,,,,,,,,,,,,,2,Karla",
  ].join("\n");
  const r = compare(generated, reference);
  assert.equal(r.match, 3);
  assert.equal(r.zeroVsBlank.length, 1);
  assert.equal(r.diffs.length, 1);
  assert.equal(r.diffs[0].gen, "21");
});

test("runTranscript: one call yields detailed CSV, sheet CSV and log; month follows the chat when the file name is off", () => {
  const run = runTranscript(CHAT, { fileName: "201610.txt" });
  assert.equal(run.yyyymm, "202610");
  assert.ok(run.rows.length > 0);
  assert.match(run.detailedCsv, /^date,/);
  assert.match(run.sheetCsv.split("\n")[0], /centumth/i);
  assert.match(run.unparsedLog, /UNPARSED FRAGMENTS/);
  assert.equal(runTranscript(CHAT, { fileName: "202610.txt" }).yyyymm, "202610");
});
