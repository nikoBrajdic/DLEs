#!/usr/bin/env node
/**
 * Compare a generated sheet CSV (make-sheet-csv.js) against the hand-made
 * spreadsheet export. Only the left-hand daily score table of the reference is
 * read (running/avg rows and the win tables to the right are ignored).
 *
 * Usage: node scripts/compare-sheet-csv.js <generated.csv> <reference.csv>
 */

const fs = require("fs");

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') {
        quoted = false;
      } else {
        cell += c;
      }
    } else if (c === '"') {
      quoted = true;
    } else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += c;
    }
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

const PERSON = (name) => {
  const n = name.trim().toLowerCase();
  const city = n.includes("-");
  const base = n.split(/[\s-]/)[0];
  const known = { filip: "Filip", "filiš": "Filip", karla: "Karla", iva: "Iva", niko: "Niko", "f+k": "F+K", "n+i": "N+I" };
  return known[base] ? { who: known[base], city } : null;
};

/** key = `${game}|${who}|${part}|${day}` -> raw cell string */
function readTable(csv) {
  const rows = parseCsv(csv);
  const head = rows.findIndex((r) => r.some((c) => c.trim().toLowerCase() === "centumth"));
  if (head < 0) throw new Error("no 'centumth' header row found");
  const first = rows[head].findIndex((c) => c.trim().toLowerCase() === "centumth");
  const games = rows[head];
  const names = rows[head + 1];
  const cols = [];
  let game = "";
  for (let c = first; c < names.length; c++) {
    const p = PERSON(names[c] || "");
    if (!p) break;
    if (games[c] && games[c].trim()) game = games[c].trim().toLowerCase();
    cols.push({ c, game, who: p.who, part: p.city ? "city" : "value" });
  }
  const cells = new Map();
  const dayCol = first - 1;
  for (let r = head + 2; r < rows.length; r++) {
    const day = Number(rows[r][dayCol]);
    if (!Number.isInteger(day) || day < 1 || day > 31 || rows[r][dayCol].trim() === "") continue;
    for (const col of cols) {
      cells.set(`${col.game}|${col.who}|${col.part}|${day}`, (rows[r][col.c] || "").trim());
    }
  }
  return { cells, cols };
}

const num = (s) => (s === "" ? null : Number(String(s).replace(/,/g, "")));

function compare(genCsv, refCsv) {
  const gen = readTable(genCsv);
  const ref = readTable(refCsv);
  const keys = new Set([...gen.cells.keys(), ...ref.cells.keys()]);
  const result = { match: 0, diffs: [], onlyGen: [], onlyRef: [], zeroVsBlank: [], skippedBlankDays: 0 };
  // Days the reference has no data at all for (month not filled in yet) are not compared.
  const refDays = new Set();
  for (const [k, v] of ref.cells) if (v !== "") refDays.add(Number(k.split("|")[3]));

  const sorted = [...keys].sort((a, b) => {
    const [ga, wa, , da] = a.split("|");
    const [gb, wb, , db] = b.split("|");
    return ga.localeCompare(gb) || Number(da) - Number(db) || wa.localeCompare(wb);
  });
  for (const key of sorted) {
    const [game, who, part, dayStr] = key.split("|");
    const day = Number(dayStr);
    const g = gen.cells.get(key) ?? "";
    const r = ref.cells.get(key) ?? "";
    if (!ref.cells.has(key) && g === "") continue;
    if (!gen.cells.has(key) && r === "") continue;
    if (!refDays.has(day)) {
      if (g !== "") result.skippedBlankDays++;
      continue;
    }
    const label = { game, who, part, day, gen: g, ref: r };
    if (g === r || (part === "value" && num(g) !== null && num(g) === num(r))) {
      if (g !== "" || r !== "") result.match++;
    } else if (part === "value" && ((g === "" && num(r) === 0) || (r === "" && num(g) === 0))) {
      result.zeroVsBlank.push(label);
    } else if (r === "") {
      result.onlyGen.push(label);
    } else if (g === "") {
      result.onlyRef.push(label);
    } else {
      result.diffs.push(label);
    }
  }
  return result;
}

function format(result) {
  const out = [];
  const list = (title, items) => {
    out.push(`${title}: ${items.length}`);
    for (const i of items) {
      out.push(`  day ${String(i.day).padStart(2)} ${i.game.padEnd(10)} ${i.who.padEnd(5)}${i.part === "city" ? " (city)" : ""}  generated=${JSON.stringify(i.gen)}  reference=${JSON.stringify(i.ref)}`);
    }
  };
  out.push(`Matching cells: ${result.match}`);
  list("Different values", result.diffs);
  list("In generated only (reference blank)", result.onlyGen);
  list("In reference only (generated blank)", result.onlyRef);
  list("Reference/generated 0 vs blank", result.zeroVsBlank);
  if (result.skippedBlankDays) {
    out.push(`Generated cells on days the reference leaves empty (not compared): ${result.skippedBlankDays}`);
  }
  return out.join("\n");
}

if (require.main === module) {
  const [genPath, refPath] = process.argv.slice(2);
  if (!genPath || !refPath) {
    console.log("Usage: node scripts/compare-sheet-csv.js <generated.csv> <reference.csv>");
    process.exitCode = 1;
  } else {
    const result = compare(fs.readFileSync(genPath, "utf8"), fs.readFileSync(refPath, "utf8"));
    console.log(format(result));
    process.exitCode = result.diffs.length || result.onlyGen.length || result.onlyRef.length ? 3 : 0;
  }
}

module.exports = { compare, format, parseCsv };
