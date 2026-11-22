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
  "[10/1/26, 9:02:00 AM] Ona Neka Iva 🤍 Moškov, Žena S Kojom Živim: TimeGuessr #1219 — 3,000/50,000",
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
  assert.equal(csv[2], "1,117,0,0,0,0,0,69,0,0,0,0,0,0,0,0,0,0,3000");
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
  assert.match(csv[4], /,0,,600,otočac,0,,0,$/);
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
  assert.equal(r.match, 4);
  assert.ok(r.zeroVsBlank.length > 1, "generated 0 placeholders against blank reference cells");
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

test("dates: Dokle follows the message date, Timeguessr its fixed anchor (#1267 = 2026-11-18)", () => {
  const text = [
    "[11/20/26, 12:30:00 AM] Karla Čižmešija: Dokle? #999 · 600 km",
    "📍 Vukovar → Otočac",
    "🏆 Dalje od 70 % igrača",
    "",
    "🚌 🚲 🚶 🚶",
    "[11/21/26, 9:00:00 AM] Filip Kovačić: TimeGuessr #1267 — 33,479/50,000",
    "",
    "1⃣ 🏆6.223 · 📅 1y · 🌍 2564.7km",
    "2⃣ 🏆5.470 · 📅 19y · 🌍 351.2km",
    "3⃣ 🏆4.823 · 📅 15y · 🌍 1065.9km",
    "4⃣ 🏆7.485 · 📅 12y · 🌍 581m",
    "5⃣ 🏆9.478 · 📅 4y · 🌍 1.0km",
  ].join("\n");
  const { rows } = extractAll(parseExport(text, { monthHint: 11 }));
  const dokle = rows.find((r) => r.game === "dokle");
  assert.equal(dokle.date, "2026-11-20");
  assert.equal(dokle.dateSource, "message");
  const tg = rows.find((r) => r.game === "timeguessr");
  assert.equal(tg.date, "2026-11-18");
  assert.equal(tg.dateSource, "puzzle_no");
});
