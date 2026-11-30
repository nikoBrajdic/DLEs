const test = require("node:test");
const assert = require("node:assert/strict");

const { parseExport } = require("../../src/results/whatsapp-export");
const { extractAll, scanMessage } = require("../../src/results/extract-results");
const parsers = require("../../src/results/game-parsers");
const { toCsv } = require("../parse-whatsapp-results");

function scan(text, messageDate = "2026-11-05") {
  return scanMessage(text.split("\n"), { messageDate });
}

function single(text, game) {
  const { blocks } = scan(text);
  assert.equal(blocks.length, 1, `expected one block, got ${blocks.length}`);
  assert.equal(blocks[0].row.game, game);
  return blocks[0].row;
}

test("export: iOS bracket format, multi-line messages, system lines, placeholders", () => {
  const text = [
    "Messages and calls are end-to-end encrypted.",
    "[11/1/26, 12:27:35 AM] Filip: Framed #1696",
    "🎥 🟥 🟩 ⬛ ⬛ ⬛ ⬛",
    "",
    "https://framed.wtf",
    "[11/1/26, 1:37:08 PM] - [System notification]",
    "[11/1/26, 1:38:00 PM] You: <image omitted> hello",
    "[11/1/26, 1:39:00 PM] You: <sticker omitted>",
    "[11/1/26, 12:00:00 PM] Ona: noon",
  ].join("\n");
  const parsed = parseExport(text, { monthHint: 11 });
  assert.equal(parsed.preamble.length, 1);
  assert.equal(parsed.messages.length, 5);
  const [framed, system, image, sticker, noon] = parsed.messages;
  assert.equal(framed.time, "00:27:35");
  assert.equal(framed.rawLines.length, 4);
  assert.equal(system.system, true);
  assert.equal(image.bodyLines[0].trim(), "hello");
  assert.equal(sticker.mediaOnly, true);
  assert.equal(noon.time, "12:00:00");
});

test("export: Android dash format, 24h clock and day-first dates", () => {
  const text = [
    "13/11/2026, 17:30 - Ona: Poople #456 6/6",
    "13/11/2026, 17:31 - ~ Filip: hi: there",
    "14/11/2026, 09:05 - Filip changed the subject to \"a: b\"",
  ].join("\n");
  const parsed = parseExport(text, { monthHint: 11 });
  assert.equal(parsed.dateOrder.order, "DMY");
  assert.deepEqual(
    parsed.messages.map((m) => [m.date, m.time, m.sender]),
    [
      ["2026-11-13", "17:30:00", "Ona"],
      ["2026-11-13", "17:31:00", "Filip"],
      ["2026-11-14", "09:05:00", null],
    ]
  );
  assert.equal(parsed.messages[1].rawLines[0], "hi: there");
});

test("export: ambiguous numeric dates use the YYYYMM filename hint", () => {
  const text = "[11/2/26, 8:00:00 AM] A: x\n[11/3/26, 8:00:00 AM] A: y";
  assert.equal(parseExport(text, { monthHint: 11 }).messages[0].date, "2026-11-02");
  assert.equal(parseExport(text, { monthHint: 2 }).messages[0].date, "2026-02-11");
  const dmy = parseExport("[02/11/26, 8:00:00 AM] A: x\n[03/11/26, 8:00:00 AM] A: y", {
    monthHint: 11,
  });
  assert.equal(dmy.dateOrder.order, "DMY");
  assert.equal(dmy.messages[0].date, "2026-11-02");
});

test("centumth: native and app formats", () => {
  const native = single(
    [
      "Centumth Nov 3, 2026 - Top 100 Things People Do in the Shower",
      "🟠 16 | 🟠 17 | 🟠 14 | 🟢 63 | 🔵 86",
      "Total: 196/490 🥈",
      "",
      "https://www.centumth.com",
    ].join("\n"),
    "centumth"
  );
  assert.equal(native.format, "native");
  assert.equal(native.puzzleDate, "2026-11-03");
  assert.equal(native.score, 196);
  assert.equal(native.maxScore, 490);
  assert.deepEqual(native.slots, [16, 17, 14, 63, 86]);
  assert.equal(native.extra.medal, "🥈");
  assert.deepEqual(native.notes, []);

  const app = single("❌ | 🎯 96 | 🎯 97 | 🟠 18 | 🟡 35 - 246/490", "centumth");
  assert.equal(app.format, "app");
  assert.deepEqual(app.slots, ["", 96, 97, 18, 35]);
  assert.equal(app.score, 246);
});

test("majority: native and app formats, including 0/5", () => {
  const native = single(
    "Majority #62\n⭐☆☆☆⭐\n2/5 majorities · 69% crowd sync\nhttps://www.majoritygame.com",
    "majority"
  );
  assert.equal(native.puzzleNo, 62);
  assert.equal(native.score, 2);
  assert.equal(native.pct, 69);
  const app = single("☆☆☆☆☆ - 6% crowd sync", "majority");
  assert.equal(app.score, 0);
  assert.equal(app.pct, 6);
});

test("maptap: native, app, and weighted total check", () => {
  const native = single(
    "www.maptap.gg November 22\n97🔥 93🏆 89🎉 96🔥 63😑\nFinal score: 845",
    "maptap"
  );
  assert.equal(native.puzzleDate, "2026-11-22");
  assert.equal(native.score, 845);
  assert.deepEqual(native.notes, []);
  const app = single("100🎯 90🎉 97🔥 85🌟 63🤨 - 828", "maptap");
  assert.equal(app.score, 828);
  assert.deepEqual(app.notes, []);
});

test("magnitudle: Score:, legacy Overall Score, Total:, and title-less shares", () => {
  const bars = ["🟥⬜⬜⬜⬜ 12", "🟥🟥🟥🟥🟥 100", "🟥🟥🟥🟥⬜ 79", "⬜⬜⬜⬜⬜ 0", "🟥🟥⬜⬜⬜ 65"];
  const current = single(
    ["Magnitudle — Size It Up", "2026-11-10", "", "Score: 256/500", "", ...bars, "", "https://magnitudle.com/size-it-up"].join("\n"),
    "magnitudle"
  );
  assert.equal(current.puzzleDate, "2026-11-10");
  assert.equal(current.score, 256);
  assert.deepEqual(current.notes, []);

  const numbered = single(["Size It Up", "#99", "", "Score: 256/500", ...bars].join("\n"), "magnitudle");
  assert.equal(numbered.puzzleNo, 99);

  const legacy = single(["Size It Up", "Overall Score 256", ...bars].join("\n"), "magnitudle");
  assert.equal(legacy.score, 256);
  assert.match(legacy.notes.join(";"), /Overall Score/);

  const app = single([...bars, "Total: 256"].join("\n"), "magnitudle");
  assert.equal(app.format, "app");
  assert.match(app.notes.join(";"), /Total/);

  const noTotal = single(bars.join("\n"), "magnitudle");
  assert.equal(noTotal.score, 256);
  assert.match(noTotal.notes.join(";"), /derived/);

  const titleless = single(["Score: 256/500", ...bars].join("\n"), "magnitudle");
  assert.equal(titleless.score, 256);
  assert.match(titleless.notes.join(";"), /title line missing/);
});

test("topfive: native, app, and shapes that are not Top 5", () => {
  const native = single(
    "Top 5 Countries by number of time zones (#982)\n🟧🟩⬜⬜⬜🟨⬜⬜\nhttps://topfivetrivia.com/?utm_medium=share",
    "topfive"
  );
  assert.equal(native.puzzleNo, 982);
  assert.equal(native.score, 3);
  assert.equal(native.extra.misses, 5);
  const app = single("⬜⬜⬜⬜⬜", "topfive");
  assert.equal(app.score, 0);
  assert.equal(scan("⬜⬜⬜⬜").blocks.length, 0);
  assert.equal(scan("🟧🟧🟧🟧🟧🟧🟧🟥⬛⬛⬛⬛").blocks[0].row.game, "trivmount");
});

test("trivmount: native count, summit, app", () => {
  const native = single("Trivmount #37 8/12\n🟧🟧🟧🟧🟧🟧🟧🟧🟥⬛⬛⬛\nhttps://trivmount.com", "trivmount");
  assert.equal(native.score, 8);
  assert.deepEqual(native.notes, []);
  const summit = single("Trivmount #42 ⛰️ SUMMIT\n🟧🟧🟧🟧🟧🟧🟧🟧🟧🟧🟧🟧\nhttps://trivmount.com", "trivmount");
  assert.equal(summit.score, 12);
  assert.equal(summit.solved, 1);
  assert.equal(single("🟧🟧🟧🟧🟥⬛⬛⬛⬛⬛⬛⬛", "trivmount").score, 4);
});

test("framed: native and app, solved or not", () => {
  const native = single("Framed #1696\n🎥 🟥 🟩 ⬛ ⬛ ⬛ ⬛\n\nhttps://framed.wtf", "framed");
  assert.equal(native.score, 2);
  assert.equal(native.solved, 1);
  const lost = single("🎥 🟥 🟥 🟥 🟥 🟥 🟥", "framed");
  assert.equal(lost.score, "");
  assert.equal(lost.solved, 0);
});

test("guessmyart: Croatian and English dates, 5 or 7 drawings, app format", () => {
  const hr = single(
    "GuessMyArt 1. stu 2026.\n🎨 5/5 🟩🟩🟩🟩🟩\nBeat 84% of players\nhttps://www.guessmyart.com",
    "guessmyart"
  );
  assert.equal(hr.puzzleDate, "2026-11-01");
  assert.equal(hr.pct, 84);
  const en = single("GuessMyArt 4 Nov 2026\n🎨 2/7 🟩🟥🟩🟥🟥🟥🟥\nBeat 3% of players", "guessmyart");
  assert.equal(en.puzzleDate, "2026-11-04");
  assert.equal(en.maxScore, 7);
  assert.deepEqual(en.notes, []);
  const app = single("🎨 🟩🟩🟩🟩🟩 - 83%", "guessmyart");
  assert.equal(app.pct, 83);
});

test("dokle: shares are skipped silently, not parsed and not reported as unparsed", () => {
  const shares = [
    "Dokle? #13 · 494 km\n📍 Vukovar → Pazin\n🏆 Dalje od 74 % igrača\n\n🚌 🚲 🚶 🚶\n🚌 🚌 🚌 🚆\n\nhttps://dokle.eu",
    "803 km\n📍 Vukovar → Primošten\n🏆 Dalje od 95 % igrača\n\n🚌 🚲 🚗 🚌\n🚌 🚌 🚌 🚌",
    "768 km\n📍 Vukovar → Vodice\n\n🚌 🚌 🚶 🚌",
  ];
  for (const text of shares) {
    const r = scan(text);
    assert.equal(r.blocks.length, 0);
    assert.equal(r.fragments.length, 0);
    assert.equal(r.leftovers.length, 0);
    assert.deepEqual(r.ignoredShares, ["dokle"]);
  }
  const mixed = scan("Centumth Nov 5, 2026 - Topic\n🎯 97 | 🟠 20 | ❌ | ❌ | ❌\nTotal: 117/490\nhttps://www.centumth.com\nDokle? #13 · 494 km\n📍 A → B\n\n🚌 🚲");
  assert.equal(mixed.blocks.length, 1);
  assert.equal(mixed.blocks[0].row.game, "centumth");
  assert.equal(mixed.fragments.length, 0);
  assert.equal(mixed.ignoredShares.length, 1);
});

test("bandle, timeguessr and poople native shares", () => {
  const bandle = single(
    "Bandle #1537 2/6\n🟥🟩⬜⬜⬜⬜\nFound: 62/63 (98.4%)\nCurrent Streak: 11 (max 23)\n#Bandle \nhttps://bandle.app",
    "bandle"
  );
  assert.equal(bandle.score, 2);
  assert.equal(bandle.extra.streak, "11");

  const tgOna = single(
    "TimeGuessr #1250 — 34,843/50,000\n\n1⃣ 🏆6049 - 📅9y - 🌍951.1km\n2⃣ 🏆5996 - 📅17y - 🌍201.4m\n3⃣ 🏆5998 - 📅19y - 🌍83.0m\n4⃣ 🏆7000 - 📅11y - 🌍35.9m\n5⃣ 🏆9800 - 📅2y - 🌍8.3m",
    "timeguessr"
  );
  assert.equal(tgOna.score, 34843);
  assert.equal(tgOna.slots[0], 6049);
  const tgFilip = single(
    "TimeGuessr #1250 — 33,479/50,000\n\n1⃣ 🏆6.223 · 📅 1y · 🌍 2564.7km\n2⃣ 🏆5.470 · 📅 19y · 🌍 351.2km\n3⃣ 🏆4.823 · 📅 15y · 🌍 1065.9km\n4⃣ 🏆7.485 · 📅 12y · 🌍 581m\n5⃣ 🏆9.478 · 📅 4y · 🌍 1.0km",
    "timeguessr"
  );
  assert.equal(tgFilip.score, 33479);
  assert.deepEqual(tgFilip.notes, []);

  const poople = single("Poople #456 6/6\n⬜⬜⬜⬜\n🟫⬜⬜⬜\n\n🟫🟫⬜⬜\n🟫🟫⬜⬜\n🟫🟫🟫⬜\n🟫🟫🟫🟫\n\nhttps://poople.io/", "poople");
  assert.equal(poople.score, 6);
  assert.equal(poople.extra.rows, 6);
});

test("one message: several native shares plus comments; wrap-up with comments", () => {
  const native = scan(
    [
      "Majority #62",
      "⭐☆☆☆⭐",
      "2/5 majorities · 69% crowd sync",
      "https://www.majoritygame.com",
      "",
      "Trivmount #37 8/12",
      "🟧🟧🟧🟧🟧🟧🟧🟧🟥⬛⬛⬛",
      "https://trivmount.com",
    ].join("\n")
  );
  assert.deepEqual(native.blocks.map((b) => b.row.game), ["majority", "trivmount"]);

  const wrap = scan(
    [
      "❌ | 🎯 96 | 🎯 97 | 🟠 18 | 🟡 35 - 246/490",
      "očekivao sam manje",
      "",
      "⭐☆☆☆☆ - 43% crowd sync",
      "",
      "🎥 🟥 🟥 🟩 ⬛ ⬛ ⬛",
      "kak sam glup",
    ].join("\n")
  );
  assert.deepEqual(wrap.blocks.map((b) => b.row.game), ["centumth", "majority", "framed"]);
  assert.equal(wrap.blocks[0].comments[0], "očekivao sam manje");
  assert.equal(wrap.blocks[1].comments, undefined);
  assert.equal(wrap.blocks[2].comments[0], "kak sam glup");
  assert.equal(wrap.fragments.length, 0);
});

test("glued text: result URL stuck to the next share, URL after a bar row, text before cells", () => {
  const glued = scan(
    "https://magnitudle.com/size-it-upMagnitudle — Size It Up\n2026-11-04\n\nScore: 262/500\n\n🟥🟥⬜⬜⬜ 42\n🟥🟥🟥⬜⬜ 53\n🟥🟥🟥🟥🟥 100\n🟥🟥⬜⬜⬜ 40\n🟥⬜⬜⬜⬜ 27"
  );
  assert.equal(glued.blocks.length, 1);
  assert.equal(glued.blocks[0].row.score, 262);
  assert.equal(glued.fragments.length, 0);

  const urlOnBar = scan(
    "Score: 134/500\n🟥🟥⬜⬜⬜ 30\n🟥⬜⬜⬜⬜ 27\n⬜⬜⬜⬜⬜ 0\n⬜⬜⬜⬜⬜ 2\n⬜⬜⬜⬜⬜ 75 https://magnitudle.com/size-it-up"
  );
  assert.equal(urlOnBar.blocks[0].row.slots.length, 5);

  const prefix = single("evo ga klošar🟢 52 | 🟢 60 | ❌ | 🟡 47 | 🟢 56 - 215/490", "centumth");
  assert.equal(prefix.score, 215);
  assert.match(prefix.notes.join(";"), /text before result/);
});

test("unknown result-like text is reported, plain chat is not", () => {
  const unknown = scan("Wordle 1,234 3/6\n⬛🟨⬛⬛⬛\n🟩🟩🟩🟩🟩");
  assert.equal(unknown.blocks.length, 0);
  assert.equal(unknown.fragments.length, 1);
  assert.equal(unknown.fragments[0].unknownGame, "Wordle");

  const title = scan("Centumth Nov 5, 2026 - Top 100 Things\nnot a real body");
  assert.equal(title.fragments.length, 1);

  assert.equal(scan("Majority spoiler").fragments.length, 0);
  assert.equal(scan("top 5 si bolji... 😂").fragments.length, 0);
  assert.equal(scan("Glupsam bio na #5").fragments.length, 0);
});

test("extractAll: names You, resolves dates from puzzle numbers, flags duplicates, writes CSV", () => {
  const lines = [];
  for (let day = 1; day <= 4; day++) {
    lines.push(`[11/${day}/26, 10:00:00 AM] Ona: Majority #${60 + day}`);
    lines.push("⭐☆☆☆⭐", "2/5 majorities · 69% crowd sync", "https://www.majoritygame.com");
  }
  // posted after midnight for the previous day's puzzle
  lines.push("[11/5/26, 12:05:00 AM] Ona: Majority #64", "⭐☆☆☆⭐", "2/5 majorities · 69% crowd sync");
  lines.push("[11/3/26, 11:00:00 AM] You: ☆☆☆☆☆ - 6% crowd sync");
  lines.push("[11/3/26, 11:05:00 AM] You: ☆☆☆☆☆ - 6% crowd sync");
  lines.push('[11/3/26, 11:10:00 AM] You: say "hi", ok');
  const parsed = parseExport(lines.join("\n"), { monthHint: 11 });
  const result = extractAll(parsed, { you: "Niko Brajdić", aliases: { Ona: "Iva" } });

  const iva = result.rows.filter((r) => r.person === "Iva");
  assert.equal(iva.length, 5);
  const late = iva.find((r) => r.messageDate === "2026-11-05" && r.puzzleNo === 64);
  assert.equal(late.date, "2026-11-04");
  assert.equal(late.dateSource, "puzzle_no");
  assert.equal(result.dupGroups.length, 2);
  assert.equal(result.rows.filter((r) => r.person === "Niko Brajdić").length, 2);

  const csv = toCsv(result.rows);
  const header = csv.split("\n")[0];
  assert.match(header, /^date,date_source,message_date,time,person,game,format,puzzle_no/);
  assert.match(csv, /"Majority #61\n⭐☆☆☆⭐\n2\/5 majorities · 69% crowd sync\nhttps:\/\/www\.majoritygame\.com"/);
});

test("parseLooseDate understands the date spellings seen in shares", () => {
  const { parseLooseDate } = parsers;
  assert.equal(parseLooseDate("Nov 1, 2026", "2026-11-01"), "2026-11-01");
  assert.equal(parseLooseDate("November 22", "2026-11-22"), "2026-11-22");
  assert.equal(parseLooseDate("1. stu 2026.", "2026-11-01"), "2026-11-01");
  assert.equal(parseLooseDate("31 Dec", "2027-01-01"), "2026-12-31");
  assert.equal(parseLooseDate("garbage", "2026-11-01"), null);
});

test("earlier app versions: total under the Centumth cells, Majority stars apart from crowd sync", () => {
  const centumth = single("❌ | ❌ | 🟡 46 | 🟠 15 | 🟢 73\nTotal: 134/490 🥉", "centumth");
  assert.equal(centumth.score, 134);
  assert.equal(centumth.extra.medal, "🥉");
  const split = single("⭐⭐☆☆⭐\n3/5 majorities · 61% crowd sync", "majority");
  assert.equal(split.score, 3);
  assert.equal(split.pct, 61);
  assert.equal(single("☆⭐☆☆☆\n37% crowd sync", "majority").pct, 37);
  assert.equal(single("Majority #61\n⭐⭐☆☆⭐\n3/5 majorities · 63%", "majority").pct, 63);
});

test("a share URL in the middle of a line is split off, leaving the trailing text as comment", () => {
  const { blocks, leftovers } = scan(
    "Top 5 Largest moons in our solar system (#951)\n🟦🟥🟨⬜⬜⬜⬜🟧⬜ https://topfivetrivia.com/?utm_medium=share a dobro je krenulo"
  );
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].row.game, "topfive");
  assert.equal(leftovers[0].text, "a dobro je krenulo");
});

test("oddling and farflung: native shares and the app's compact lines", () => {
  const oddNative = single(
    "oddling. ✦ 2026-11-30\n242/700 points · 6/7 missions landed\n🟩⬜⬛⬜🟪🟨⬜\nHow far can your estimates fly?\nhttps://oddling.io/",
    "oddling"
  );
  assert.equal(oddNative.puzzleDate, "2026-11-30");
  assert.equal(oddNative.score, 242);
  assert.equal(oddNative.maxScore, 700);
  assert.equal(oddNative.grid, "🟩⬜⬛⬜🟪🟨⬜");
  assert.equal(oddNative.extra.landed, 6);
  const oddApp = single("🚀 🟩⬜⬛⬜🟪🟨⬜ - 242/700", "oddling");
  assert.equal(oddApp.format, "app");
  assert.equal(oddApp.score, 242);

  const ffNative = single(
    "Farflung #57 · 195/500 km\nUncommon · Rare · Miss · Rare · Miss\nhttps://farflung.game/s/6hxv7t?e=57",
    "farflung"
  );
  assert.equal(ffNative.puzzleNo, 57);
  assert.equal(ffNative.score, 195);
  assert.equal(ffNative.maxScore, 500);
  assert.deepEqual(ffNative.slots, [3, 4, 0, 4, 0]);
  assert.equal(ffNative.extra.misses, 2);
  const ffApp = single("🧭 195/500 km - Uncommon · Rare · Miss · Rare · Miss", "farflung");
  assert.equal(ffApp.format, "app");
  assert.equal(ffApp.score, 195);
  const practice = single("Farflung ∞ · 90/500 km*\nMiss · Miss · Miss · Miss · Rare", "farflung");
  assert.match(practice.notes.join(";"), /not the daily/);
  assert.match(practice.notes.join(";"), /assisted/);
  assert.equal(scan("🧭 195/500 km - Uncommon · Rare · Miss · Rare · Miss").fragments.length, 0);
});
