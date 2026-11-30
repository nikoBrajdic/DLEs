/**
 * Shared by the CLI scripts and the app's parser button: export text in,
 * detailed CSV, simple sheet CSV, unparsed log and summary out.
 */

const { parseExport } = require("./whatsapp-export");
const { extractAll, GAME_ORDER } = require("./extract-results");
const { buildSheet, sheetToCsv } = require("./sheet");

const CSV_COLUMNS = [
  "date",
  "date_source",
  "message_date",
  "time",
  "person",
  "game",
  "format",
  "puzzle_no",
  "puzzle_date",
  "score",
  "max_score",
  "pct",
  "s1",
  "s2",
  "s3",
  "s4",
  "s5",
  "grid",
  "solved",
  "extra",
  "comment",
  "dup",
  "notes",
  "raw",
  "source_line",
];

function csvCell(value) {
  const s = value === undefined || value === null ? "" : String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function rowToCsv(r) {
  const cells = {
    date: r.date,
    date_source: r.dateSource,
    message_date: r.messageDate,
    time: r.time,
    person: r.person,
    game: r.game,
    format: r.format,
    puzzle_no: r.puzzleNo,
    puzzle_date: r.puzzleDate,
    score: r.score,
    max_score: r.maxScore,
    pct: r.pct,
    s1: r.slots[0],
    s2: r.slots[1],
    s3: r.slots[2],
    s4: r.slots[3],
    s5: r.slots[4],
    grid: r.grid,
    solved: r.solved,
    extra: Object.entries(r.extra)
      .map(([k, v]) => `${k}=${v}`)
      .join("; "),
    comment: r.comment,
    dup: r.dup,
    notes: r.notes.join("; "),
    raw: r.raw,
    source_line: r.sourceLine,
  };
  return CSV_COLUMNS.map((c) => csvCell(cells[c])).join(",");
}

function toCsv(rows, { bom = false } = {}) {
  const lines = [CSV_COLUMNS.join(","), ...rows.map(rowToCsv)];
  return `${bom ? "\uFEFF" : ""}${lines.join("\n")}\n`;
}

function tally(items, keyFn) {
  const map = new Map();
  for (const item of items) {
    const key = keyFn(item);
    map.set(key, (map.get(key) || 0) + 1);
  }
  return [...map.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])));
}

function buildSummary(file, parsed, result) {
  const { rows, unparsed, stats, dupGroups } = result;
  const out = [];
  const line = (s = "") => out.push(s);
  line(`Input: ${file}`);
  line(
    `Date order: ${parsed.dateOrder.order} (${parsed.dateOrder.reason}); ` +
      `export lines before first message: ${parsed.preamble.length}`
  );
  line(
    `Messages: ${stats.messages} (system ${stats.system}, media/placeholder only ${stats.mediaOnly}, ` +
      `chat without results ${stats.chatOnly}, with parsed results ${stats.withResults}, ` +
      `unparsed result-like ${stats.unparsedMessages})`
  );
  line(`Result rows: ${rows.length}; unparsed fragments: ${stats.unparsedFragments}`);
  const ignored = Object.entries(stats.ignored || {});
  if (ignored.length) {
    line(`Shares recognised and skipped on purpose: ${ignored.map(([g, n]) => `${g} (${n})`).join(", ")}`);
  }
  line();
  line("Rows per game (native / app format):");
  for (const game of GAME_ORDER) {
    const gr = rows.filter((r) => r.game === game);
    if (!gr.length) continue;
    const native = gr.filter((r) => r.format === "native").length;
    line(`  ${game.padEnd(11)} ${String(gr.length).padStart(4)}  (${native} native / ${gr.length - native} app)`);
  }
  line();
  line("Rows per person:");
  for (const [person, n] of tally(rows, (r) => r.person)) {
    const gamesBy = tally(rows.filter((r) => r.person === person), (r) => r.game)
      .map(([g, c]) => `${g}:${c}`)
      .join(" ");
    line(`  ${person}: ${n}  [${gamesBy}]`);
  }
  line();
  const noted = rows.filter((r) => r.notes.length);
  line(`Rows with notes (variants / inconsistencies): ${noted.length}`);
  for (const [note, n] of tally(
    noted.flatMap((r) => r.notes.map((note) => `${r.game}: ${note.replace(/\d+/g, "N")}`)),
    (x) => x
  )) {
    line(`  ${String(n).padStart(3)}x ${note}`);
  }
  line();
  const sources = tally(rows, (r) => r.dateSource);
  line(`Date source: ${sources.map(([k, n]) => `${k} ${n}`).join(", ")}`);
  const lateNight = rows.filter((r) => r.dateSource === "message" && r.time < "04:00:00");
  line(`Rows dated from the message with a 00:00-04:00 timestamp (may belong to the previous day): ${lateNight.length}`);
  line();
  line(`Duplicate person/game/day groups: ${dupGroups.length}`);
  for (const g of dupGroups) {
    line(
      `  ${g[0].date} ${g[0].person} ${g[0].game} x${g.length} (lines ${g
        .map((r) => r.sourceLine)
        .join(", ")})`
    );
  }
  line();
  line(`Unparsed fragments by reason:`);
  for (const [reason, n] of tally(unparsed, (u) => u.reason)) line(`  ${String(n).padStart(3)}x ${reason}`);
  const unknown = tally(unparsed.filter((u) => u.unknownGame), (u) => u.unknownGame);
  if (unknown.length) {
    line(`Shares from games without a parser: ${unknown.map(([g, n]) => `${g} (${n})`).join(", ")}`);
  }
  return out.join("\n");
}

function buildUnparsedLog(summary, unparsed) {
  const out = [summary, "", "=".repeat(72), "UNPARSED FRAGMENTS", "=".repeat(72), ""];
  if (!unparsed.length) out.push("(none)");
  for (const u of unparsed) {
    out.push(`[line ${u.line}] ${u.date} ${u.time} ${u.person}`);
    out.push(`reason: ${u.reason}`);
    out.push(u.text.split("\n").map((l) => `  | ${l}`).join("\n"));
    out.push("");
  }
  return `${out.join("\n")}\n`;
}

/** YYYYMM from the file name when the chat has messages in that month, else the busiest month. */
function detectMonth(fileName, parsed) {
  const counts = new Map();
  for (const msg of parsed.messages) {
    const key = msg.date.slice(0, 7).replace("-", "");
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const m = /(\d{4})(\d{2})(?:\D|$)/.exec(fileName || "");
  const named = m && Number(m[2]) >= 1 && Number(m[2]) <= 12 ? `${m[1]}${m[2]}` : "";
  if (named && (counts.get(named) || !counts.size)) return named;
  const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  return top ? top[0] : named;
}

/**
 * @param {string} text WhatsApp export text
 * @param {{fileName?: string, you?: string, aliases?: Record<string,string>, pick?: "first"|"last"}} [opts]
 */
function runTranscript(text, opts = {}) {
  const hint = /(\d{4})(\d{2})(?:\D|$)/.exec(opts.fileName || "");
  const parsed = parseExport(text, { monthHint: hint ? Number(hint[2]) : undefined });
  const result = extractAll(parsed, { you: opts.you, aliases: opts.aliases });
  const yyyymm = detectMonth(opts.fileName, parsed);
  const summary = buildSummary(opts.fileName || "(transcript)", parsed, result);
  const sheet = yyyymm ? buildSheet(result.rows, yyyymm, { pick: opts.pick }) : null;
  return {
    yyyymm,
    rows: result.rows,
    stats: result.stats,
    unparsed: result.unparsed,
    summary,
    detailedCsv: toCsv(result.rows, { bom: opts.bom }),
    unparsedLog: buildUnparsedLog(summary, result.unparsed),
    sheetCsv: sheet ? sheetToCsv(sheet) : "",
    sheetWarnings: sheet ? sheet.warnings : [],
  };
}

module.exports = { toCsv, buildSummary, buildUnparsedLog, runTranscript, detectMonth, CSV_COLUMNS };
