/**
 * Builds the "daily scores per person" table used in the friends' spreadsheet
 * (see `dles - Listopad.csv`): one row per day, one column per game and person.
 * No running totals, averages or win tables.
 */

const PEOPLE = [
  { label: "Filip", match: /^Filip\b/ },
  { label: "Karla", match: /^Karla\b/ },
  { label: "Iva", match: /^Ona Neka Iva\b|^Iva\b/ },
  { label: "Niko", match: /^Niko\b/ },
];

// Timeguessr is played as couples in the sheet: Filip+Karla and Niko+Iva share one score.
const TEAMS = [
  { label: "F+K", members: ["Filip", "Karla"] },
  { label: "N+I", members: ["Iva", "Niko"] },
];

// `value` picks the number the sheet records for each game.
const SHEET_GAMES = [
  { id: "centumth", header: "centumth", people: true, value: (r) => r.score },
  { id: "majority", header: "majority", people: true, value: (r) => r.pct },
  { id: "magnitudle", header: "size it up", people: true, value: (r) => r.score },
  { id: "maptap", header: "maptap", people: true, value: (r) => r.score },
  { id: "timeguessr", header: "Timeguessr", teams: true, value: (r) => r.score },
];

// A day without a post for a person/game shows 0, as in the hand-made sheet.
const MISSING = 0;

const DOKLE = { id: "dokle", header: "Dokle" };

function personLabel(name) {
  const p = PEOPLE.find((x) => x.match.test(name));
  return p ? p.label : null;
}

function dokleCity(row) {
  const route = row.extra.route || "";
  const dest = route.split("→")[1];
  return dest ? dest.trim().toLowerCase() : "";
}

/**
 * @param {any[]} rows extractAll(...).rows
 * @param {string} yyyymm e.g. "202610"
 * @param {{pick?: "first"|"last"}} [opts] which post wins when a person posts a game twice for one day
 */
function buildSheet(rows, yyyymm, opts = {}) {
  const pick = opts.pick || "last";
  const prefix = `${yyyymm.slice(0, 4)}-${yyyymm.slice(4, 6)}-`;
  const year = Number(yyyymm.slice(0, 4));
  const month = Number(yyyymm.slice(4, 6));
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const warnings = [];

  const cells = new Map(); // `${game}|${label}|${day}` -> {value, extra}
  const taken = new Map();
  for (const r of rows) {
    if (!r.date.startsWith(prefix)) {
      if (SHEET_GAMES.some((g) => g.id === r.game) || r.game === "dokle") {
        warnings.push(`row outside ${yyyymm} skipped: ${r.date} ${r.person} ${r.game} (line ${r.sourceLine})`);
      }
      continue;
    }
    const label = personLabel(r.person);
    if (!label) {
      warnings.push(`unknown person "${r.person}" skipped (line ${r.sourceLine})`);
      continue;
    }
    const day = Number(r.date.slice(8, 10));
    const sheetGame = SHEET_GAMES.find((g) => g.id === r.game);
    if (!sheetGame && r.game !== "dokle") continue;

    const slot = sheetGame && sheetGame.teams
      ? TEAMS.find((t) => t.members.includes(label)).label
      : label;
    const key = `${r.game}|${slot}|${day}`;
    const value = sheetGame ? sheetGame.value(r) : r.score;
    const entry = { value, city: r.game === "dokle" ? dokleCity(r) : "", row: r, who: label };
    if (taken.has(key)) {
      const prev = taken.get(key);
      warnings.push(
        `${r.date} ${r.game} ${slot}: ${prev.length + 1} posts (${prev
          .map((e) => `${e.who} line ${e.row.sourceLine}=${e.value}`)
          .concat(`${label} line ${r.sourceLine}=${value}`)
          .join(", ")}); using the ${pick} one`
      );
      prev.push(entry);
      if (pick === "last") cells.set(key, entry);
    } else {
      taken.set(key, [entry]);
      cells.set(key, entry);
    }
  }

  const hasDokle = rows.some((r) => r.game === "dokle" && r.date.startsWith(prefix));
  const columns = [];
  for (const g of SHEET_GAMES) {
    if (g.people) {
      for (const p of PEOPLE) columns.push({ game: g.id, header: g.header, name: p.label, slot: p.label });
    } else {
      for (const t of TEAMS) columns.push({ game: g.id, header: g.header, name: t.label, slot: t.label });
    }
  }
  if (hasDokle) {
    for (const p of PEOPLE) {
      columns.push({ game: "dokle", header: DOKLE.header, name: p.label, slot: p.label, part: "km" });
      columns.push({ game: "dokle", header: DOKLE.header, name: `${p.label} - grad`, slot: p.label, part: "city" });
    }
  }

  const table = [];
  for (let day = 1; day <= daysInMonth; day++) {
    table.push({
      day,
      values: columns.map((c) => {
        const e = cells.get(`${c.game}|${c.slot}|${day}`);
        if (c.part === "city") return e ? e.city : "";
        if (!e) return MISSING;
        return e.value === "" || e.value === undefined ? "" : e.value;
      }),
    });
  }
  return { columns, table, warnings };
}

function csvCell(v) {
  const s = v === undefined || v === null ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Two header rows (game, person) then one row per day; first column is the day. */
function sheetToCsv({ columns, table }) {
  const games = [""];
  let last = null;
  for (const c of columns) {
    games.push(c.header !== last ? c.header : "");
    last = c.header;
  }
  const lines = [games, ["", ...columns.map((c) => c.name)], ...table.map((t) => [t.day, ...t.values])];
  return `${lines.map((l) => l.map(csvCell).join(",")).join("\n")}\n`;
}

module.exports = { buildSheet, sheetToCsv, PEOPLE, TEAMS, SHEET_GAMES };
