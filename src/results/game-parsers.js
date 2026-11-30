/**
 * One dedicated parser per game. Each parser is anchored on that game's own
 * first-line shape (native title line, or the compact line produced by this
 * app's share formatter in src/main/share-format.ts) and returns either null
 * or `{ consumed, row }`. There is deliberately no shared catch-all matcher.
 *
 * Parsers receive normalised lines `L` (invisibles/FE0F stripped, whitespace
 * collapsed, trimmed) and the index `i` of the anchor line.
 */

const MONTHS = {
  jan: 1, january: 1, sij: 1, sijecnja: 1, "siječnja": 1,
  feb: 2, february: 2, velj: 2, veljace: 2, "veljače": 2,
  mar: 3, march: 3, "ožu": 3, ozu: 3, "ožujka": 3,
  apr: 4, april: 4, tra: 4, travnja: 4,
  may: 5, svi: 5, svibnja: 5,
  jun: 6, june: 6, lip: 6, lipnja: 6,
  jul: 7, july: 7, srp: 7, srpnja: 7,
  aug: 8, august: 8, kol: 8, kolovoza: 8,
  sep: 9, sept: 9, september: 9, ruj: 9, rujna: 9,
  oct: 10, october: 10, lis: 10, listopada: 10,
  nov: 11, november: 11, stu: 11, studenoga: 11, studenog: 11,
  dec: 12, december: 12, pro: 12, prosinca: 12,
};

const GRID_FRAMED = "🟥🟩⬛";
const GRID_TOPFIVE = "🟥🟧🟨🟩🟦⬜";
const GRID_BANDLE = "🟥🟩🟨⬜⬛🟦";
const GRID_GUESSMYART = "🟩🟨🟧🟥⬜⬛";

const PICTO = String.raw`\p{Extended_Pictographic}`;

function pad2(n) {
  return String(n).padStart(2, "0");
}

function isoDate(y, m, d) {
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

/** Month/day without a year (MapTap): borrow the year from the message date. */
function inferYear(month, messageDate) {
  const [y, m] = messageDate.split("-").map(Number);
  if (month > m + 6) return y - 1;
  if (month < m - 6) return y + 1;
  return y;
}

function monthNumber(name) {
  return MONTHS[name.toLowerCase().replace(/\.$/, "")] || null;
}

/** "Nov 1, 2026", "November 22", "1. stu 2026.", "1 Nov 2026". */
function parseLooseDate(text, messageDate) {
  let m = /^(\p{L}+)\.? (\d{1,2})(?:st|nd|rd|th)?(?:,? (\d{4}))?\.?$/u.exec(text);
  let mon;
  let day;
  let year;
  if (m) {
    [, mon, day, year] = m;
  } else {
    m = /^(\d{1,2})\.? (\p{L}+)\.?(?: (\d{4}))?\.?$/u.exec(text);
    if (!m) return null;
    [, day, mon, year] = m;
  }
  const month = monthNumber(mon);
  if (!month) return null;
  return isoDate(year ? Number(year) : inferYear(month, messageDate), month, Number(day));
}

function count(str, ch) {
  return [...str].filter((c) => c === ch).length;
}

function urlLinesAfter(L, j, domainRe) {
  let k = j;
  while (k < L.length && L[k] === "" && k - j < 2) k++;
  return k < L.length && domainRe.test(L[k]) ? k - j + 1 : 0;
}

function baseRow(game, format) {
  return {
    game,
    format,
    puzzleNo: "",
    puzzleDate: "",
    score: "",
    maxScore: "",
    pct: "",
    slots: ["", "", "", "", ""],
    grid: "",
    solved: "",
    extra: {},
    notes: [],
  };
}

function sumSlots(slots) {
  return slots.reduce((acc, v) => acc + (v === "" ? 0 : v), 0);
}

// ---------------------------------------------------------------------------
// Centumth
// native: `Centumth Nov 1, 2026 - <topic>` / `🎯 97 | 🟠 20 | ❌ | ❌ | ❌` / `Total: 117/490 🥉`
// app:    `🎯 97 | 🟠 20 | ❌ | ❌ | ❌ - 117/490`
// ---------------------------------------------------------------------------

function centumthCells(text) {
  const parts = text.split("|").map((p) => p.trim());
  if (parts.length !== 5) return null;
  const slots = [];
  const icons = [];
  for (const part of parts) {
    if (part === "❌") {
      slots.push("");
      icons.push("❌");
      continue;
    }
    const m = new RegExp(`^(${PICTO}) ?(\\d{1,3})$`, "u").exec(part);
    if (!m) return null;
    icons.push(m[1]);
    slots.push(Number(m[2]));
  }
  return { slots, icons };
}

function finishCentumth(row, cells, total, max, notes) {
  row.slots = cells.slots;
  row.grid = cells.icons.join(" ");
  row.maxScore = max;
  if (total === null) {
    row.score = sumSlots(cells.slots);
    notes.push("total derived from rounds");
  } else {
    row.score = total;
    if (sumSlots(cells.slots) !== total) {
      notes.push(`rounds sum ${sumSlots(cells.slots)} != total ${total}`);
    }
  }
}

function parseCentumth(L, i, ctx) {
  const line = L[i];
  const head = /^Centumth (.+?) - (.+)$/.exec(line);
  if (head) {
    const cells = centumthCells(L[i + 1] || "");
    const total = /^Total: (\d+)\/(\d+)(?: (\p{Extended_Pictographic}))?$/u.exec(L[i + 2] || "");
    if (!cells || !total) return null;
    const row = baseRow("centumth", "native");
    row.puzzleDate = parseLooseDate(head[1], ctx.messageDate) || "";
    if (!row.puzzleDate) row.notes.push(`unparsed date "${head[1]}"`);
    row.extra.topic = head[2];
    if (total[3]) row.extra.medal = total[3];
    finishCentumth(row, cells, Number(total[1]), Number(total[2]), row.notes);
    const consumed = 3 + urlLinesAfter(L, i + 3, /centumth\.com/i);
    return { consumed, row };
  }

  const glued = new RegExp(
    `^(.*?)((?:❌|${PICTO} ?\\d{1,3})(?: ?\\| ?(?:❌|${PICTO} ?\\d{1,3})){4}(?: - \\d+/\\d+)?)$`,
    "u"
  ).exec(line);
  if (!glued) return null;
  const app = /^(.*?) - (\d+)\/(\d+)$/.exec(glued[2]);
  const cells = centumthCells(app ? app[1] : glued[2]);
  if (!cells) return null;
  const row = baseRow("centumth", "app");
  if (!app) row.notes.push("app format without total");
  if (glued[1]) {
    row.notes.push("text before result on the same line");
    row.leadingText = glued[1].trim();
  }
  // Earlier app versions put the total on its own line under the cells.
  const below = !app && /^Total: (\d+)\/(\d+)(?: (\p{Extended_Pictographic}))?$/u.exec(L[i + 1] || "");
  if (below) {
    row.notes.pop();
    row.notes.push("total on a separate line");
    if (below[3]) row.extra.medal = below[3];
    finishCentumth(row, cells, Number(below[1]), Number(below[2]), row.notes);
    return { consumed: 2, row };
  }
  finishCentumth(row, cells, app ? Number(app[2]) : null, app ? Number(app[3]) : 490, row.notes);
  return { consumed: 1, row };
}

// ---------------------------------------------------------------------------
// Majority
// native: `Majority #62` / `⭐☆☆☆⭐` / `2/5 majorities · 69% crowd sync`
// app:    `⭐☆☆☆⭐ - 69% crowd sync`
// ---------------------------------------------------------------------------

function normStars(s) {
  return s.replace(/★/g, "⭐");
}

function parseMajority(L, i) {
  const title = /^Majority #(\d+)$/.exec(L[i]);
  if (title) {
    const stars = /^([⭐☆★]{5})$/u.exec(L[i + 1] || "");
    const sync = /^(\d)\/5 majorities [·•-] (\d{1,3})%(?: crowd sync)?$/.exec(L[i + 2] || "");
    if (!stars || !sync) return null;
    const row = baseRow("majority", "native");
    row.puzzleNo = Number(title[1]);
    row.grid = normStars(stars[1]);
    row.score = count(row.grid, "⭐");
    row.maxScore = 5;
    row.pct = Number(sync[2]);
    if (row.score !== Number(sync[1])) {
      row.notes.push(`stars ${row.score} != majorities ${sync[1]}`);
    }
    return { consumed: 3 + urlLinesAfter(L, i + 3, /majoritygame\.com/i), row };
  }
  // Earlier app versions: stars alone, with `K/5 majorities · P% crowd sync` or `P% crowd sync` underneath.
  const split = /^([⭐☆★]{5})$/u.exec(L[i]);
  const under = split && /^(?:(\d)\/5 majorities [·•-] )?(\d{1,3})%(?: crowd sync)?$/.exec(L[i + 1] || "");
  if (under) {
    const row = baseRow("majority", "app");
    row.notes.push("stars and crowd sync on separate lines");
    row.grid = normStars(split[1]);
    row.score = count(row.grid, "⭐");
    row.maxScore = 5;
    row.pct = Number(under[2]);
    if (under[1] !== undefined && Number(under[1]) !== row.score) {
      row.notes.push(`stars ${row.score} != majorities ${under[1]}`);
    }
    return { consumed: 2, row };
  }
  const app = /^([⭐☆★]{5}) - (\d{1,3})%( crowd sync)?$/u.exec(L[i]);
  if (!app) return null;
  const row = baseRow("majority", "app");
  if (!app[3]) row.notes.push('app format without "crowd sync" label');
  row.grid = normStars(app[1]);
  row.score = count(row.grid, "⭐");
  row.maxScore = 5;
  row.pct = Number(app[2]);
  return { consumed: 1, row };
}

// ---------------------------------------------------------------------------
// MapTap
// native: `www.maptap.gg November 22` / `97🔥 93🏆 89🎉 96🔥 63😑` / `Final score: 845`
// app:    `100🎯 90🎉 97🔥 85🌟 63🤨 - 828`
// ---------------------------------------------------------------------------

function maptapRounds(text) {
  const tokens = text.split(" ");
  if (tokens.length !== 5) return null;
  const slots = [];
  const emojis = [];
  for (const t of tokens) {
    const m = new RegExp(`^(\\d{1,3})(${PICTO})?$`, "u").exec(t);
    if (!m) return null;
    slots.push(Number(m[1]));
    emojis.push(m[2] || "");
  }
  return { slots, emojis };
}

// Final score weights the five rounds 1,1,2,3,3 (verified against every
// native share in the November export).
const MAPTAP_WEIGHTS = [1, 1, 2, 3, 3];

function maptapWeighted(slots) {
  return slots.reduce((acc, v, k) => acc + v * MAPTAP_WEIGHTS[k], 0);
}

function finishMaptap(row, rounds, total) {
  row.slots = rounds.slots;
  row.grid = rounds.emojis.join(" ");
  row.maxScore = 1000;
  const expected = maptapWeighted(rounds.slots);
  if (total === null) {
    row.score = expected;
    row.notes.push("total derived from weighted rounds");
  } else {
    row.score = total;
    if (expected !== total) row.notes.push(`weighted rounds ${expected} != total ${total}`);
  }
}

function parseMaptap(L, i, ctx) {
  const title = /^(?:www\.)?maptap\.gg (.+)$/i.exec(L[i]);
  if (title) {
    const rounds = maptapRounds(L[i + 1] || "");
    const total = /^Final score: (\d+)$/i.exec(L[i + 2] || "");
    if (!rounds || !total) return null;
    const row = baseRow("maptap", "native");
    row.puzzleDate = parseLooseDate(title[1], ctx.messageDate) || "";
    if (!row.puzzleDate) row.notes.push(`unparsed date "${title[1]}"`);
    finishMaptap(row, rounds, Number(total[1]));
    return { consumed: 3 + urlLinesAfter(L, i + 3, /maptap\.gg/i), row };
  }
  const app = /^(.+) - (\d+)$/.exec(L[i]);
  const rounds = maptapRounds(app ? app[1] : L[i]);
  if (!rounds) return null;
  // A bare rounds line must carry the emoji suffixes so plain number lists never match.
  if (!app && rounds.emojis.some((e) => !e)) return null;
  const row = baseRow("maptap", "app");
  finishMaptap(row, rounds, app ? Number(app[2]) : null);
  return { consumed: 1, row };
}

// ---------------------------------------------------------------------------
// Magnitudle / Size It Up
// native: `Magnitudle — Size It Up` | `Size It Up` [`2026-11-10`|`#99`] `Score: 256/500` | `Overall Score 221`, five `🟥⬜⬜⬜⬜ 12` rows
// app:    five bar rows then `Overall Score N` | `Score: N/500` | `Total: N` (or nothing)
// ---------------------------------------------------------------------------

const MAGNITUDLE_BAR = /^([🟥⬜]{5}) (\d{1,3})$/u;
const MAGNITUDLE_TOTAL = /^(Overall Score|Score|Total):? ([\d,]+)(?:\/([\d,]+))?$/;

function readMagnitudleBars(L, j) {
  const bars = [];
  let k = j;
  while (k < L.length) {
    const m = MAGNITUDLE_BAR.exec(L[k]);
    if (!m) break;
    bars.push({ bar: m[1], score: Number(m[2]) });
    k++;
  }
  return { bars, next: k };
}

function finishMagnitudle(row, bars, total, label, notes) {
  row.slots = bars.map((b) => b.score);
  row.grid = bars.map((b) => b.bar).join(" ");
  const sum = row.slots.reduce((a, b) => a + b, 0);
  if (bars.length !== 5) notes.push(`${bars.length} round rows`);
  if (total) {
    row.score = Number(total[2].replace(/,/g, ""));
    row.maxScore = total[3] ? Number(total[3].replace(/,/g, "")) : 500;
    if (label !== "Score") notes.push(`total label "${label}"`);
    if (sum !== row.score) notes.push(`rounds sum ${sum} != total ${row.score}`);
  } else {
    row.score = sum;
    row.maxScore = 500;
    notes.push("total derived from rounds");
  }
}

function titlelessMagnitudle(L, i) {
  if (!/^Score: [\d,]+\/[\d,]+$/.test(L[i])) return false;
  let k = i + 1;
  while (L[k] === "" && k - i < 3) k++;
  return MAGNITUDLE_BAR.test(L[k] || "");
}

function parseMagnitudle(L, i) {
  const titled = /^(?:Magnitudle ?[—–-] ?)?Size It Up$/.test(L[i]);
  if (titled || titlelessMagnitudle(L, i)) {
    const row = baseRow("magnitudle", "native");
    if (!titled) row.notes.push("title line missing");
    let k = titled ? i + 1 : i;
    let total = null;
    let label = "";
    while (k < L.length && k - i <= 6) {
      const line = L[k];
      let m;
      if (line === "") {
        k++;
      } else if ((m = /^(\d{4}-\d{2}-\d{2})$/.exec(line))) {
        row.puzzleDate = m[1];
        k++;
      } else if ((m = /^#(\d+)$/.exec(line))) {
        row.puzzleNo = Number(m[1]);
        k++;
      } else if ((m = MAGNITUDLE_TOTAL.exec(line))) {
        total = m;
        label = m[1];
        k++;
      } else {
        break;
      }
    }
    const { bars, next } = readMagnitudleBars(L, k);
    if (!bars.length) return null;
    let end = next;
    if (!total && MAGNITUDLE_TOTAL.test(L[end] || "")) {
      total = MAGNITUDLE_TOTAL.exec(L[end]);
      label = total[1];
      end++;
    }
    finishMagnitudle(row, bars, total, label, row.notes);
    return { consumed: end - i + urlLinesAfter(L, end, /magnitudle\.com/i), row };
  }

  const { bars, next } = readMagnitudleBars(L, i);
  if (!bars.length) return null;
  const row = baseRow("magnitudle", "app");
  let end = next;
  let total = null;
  let label = "";
  if (MAGNITUDLE_TOTAL.test(L[end] || "")) {
    total = MAGNITUDLE_TOTAL.exec(L[end]);
    label = total[1];
    end++;
  }
  finishMagnitudle(row, bars, total, label, row.notes);
  return { consumed: end - i, row };
}

// ---------------------------------------------------------------------------
// Top 5
// native: `Top 5 <category> (#982)` / `🟧🟩⬜⬜⬜🟨⬜⬜`
// app:    grid line only
// Score = coloured tiles (items found, colour = list rank), misses = ⬜ tiles.
// ---------------------------------------------------------------------------

const TOPFIVE_GRID = new RegExp(`^[${GRID_TOPFIVE}]{5,12}$`, "u");
const TILE_ROW = /^[⬛⬜🟩🟨🟥🟧🟦🟫]{3,}$/u;

/** Top 5 ends after at most 5 hits or 5 misses, and every hit has its own list-rank colour. */
function plausibleTopfive(grid) {
  const tiles = [...grid];
  const colours = tiles.filter((t) => t !== "⬜");
  const misses = tiles.length - colours.length;
  return colours.length <= 5 && misses <= 5 && new Set(colours).size === colours.length;
}

function finishTopfive(row, grid) {
  const tiles = [...grid];
  const misses = tiles.filter((t) => t === "⬜").length;
  const hits = tiles.length - misses;
  const colours = tiles.filter((t) => t !== "⬜");
  row.grid = grid;
  row.score = hits;
  row.maxScore = 5;
  row.solved = hits === 5 ? 1 : 0;
  row.extra.misses = misses;
  row.extra.tiles = tiles.length;
  if (new Set(colours).size !== colours.length) row.notes.push("repeated colour among hits");
  if (hits > 5) row.notes.push(`${hits} hits`);
  if (misses > 5) row.notes.push(`${misses} misses`);
}

function parseTopfive(L, i) {
  const title = /^Top 5 (.+) \(#(\d+)\)$/.exec(L[i]);
  if (title) {
    if (!TOPFIVE_GRID.test(L[i + 1] || "")) return null;
    const row = baseRow("topfive", "native");
    row.puzzleNo = Number(title[2]);
    row.extra.category = title[1];
    finishTopfive(row, L[i + 1]);
    return { consumed: 2 + urlLinesAfter(L, i + 2, /topfivetrivia\.com/i), row };
  }
  // A Trivmount climb row is exactly 12 tiles of 🟧🟥⬛, which plausibleTopfive rejects.
  if (!TOPFIVE_GRID.test(L[i]) || !plausibleTopfive(L[i])) return null;
  // Top 5 shares a single grid line; neighbouring tile rows mean a multi-row game (Wordle-like).
  if (TILE_ROW.test(L[i - 1] || "") || TILE_ROW.test(L[i + 1] || "")) return null;
  const row = baseRow("topfive", "app");
  finishTopfive(row, L[i]);
  return { consumed: 1, row };
}

// ---------------------------------------------------------------------------
// Trivmount
// native: `Trivmount #37 8/12` | `Trivmount #42 ⛰ SUMMIT` / `🟧x8🟥⬛⬛⬛`
// app:    12-tile climb row only
// Score = 🟧 tiles reached; 🟥 ends the run; ⬛ unused.
// ---------------------------------------------------------------------------

const TRIVMOUNT_GRID = /^(🟧{0,12})(🟥?)(⬛*)$/u;

function trivmountGrid(text) {
  if ([...text].length !== 12) return null;
  const m = TRIVMOUNT_GRID.exec(text);
  return m ? m : null;
}

function finishTrivmount(row, grid, m) {
  row.grid = grid;
  row.score = [...m[1]].length;
  row.maxScore = 12;
  row.solved = row.score === 12 ? 1 : 0;
}

function parseTrivmount(L, i) {
  const title = /^Trivmount #(\d+) (?:(\d{1,2})\/12|⛰ ?SUMMIT)$/.exec(L[i]);
  if (title) {
    const m = trivmountGrid(L[i + 1] || "");
    if (!m) return null;
    const row = baseRow("trivmount", "native");
    row.puzzleNo = Number(title[1]);
    finishTrivmount(row, L[i + 1], m);
    if (title[2] !== undefined && Number(title[2]) !== row.score) {
      row.notes.push(`header ${title[2]}/12 != grid ${row.score}`);
    }
    return { consumed: 2 + urlLinesAfter(L, i + 2, /trivmount\.com/i), row };
  }
  const m = trivmountGrid(L[i]);
  if (!m || (m[1] === "" && m[2] === "")) return null;
  const row = baseRow("trivmount", "app");
  finishTrivmount(row, L[i], m);
  return { consumed: 1, row };
}

// ---------------------------------------------------------------------------
// Framed
// native: `Framed #1696` / `🎥 🟥 🟩 ⬛ ⬛ ⬛ ⬛`
// app:    `🎥 🟥 🟩 ⬛ ⬛ ⬛ ⬛`
// Score = guess number of the 🟩 (1-6); no 🟩 means not solved.
// ---------------------------------------------------------------------------

const FRAMED_ROW = new RegExp(`^🎥((?: [${GRID_FRAMED}])+)$`, "u");

function finishFramed(row, text) {
  const tiles = [...text.slice(2).replace(/ /g, "")];
  const win = tiles.indexOf("🟩");
  row.grid = text;
  row.maxScore = tiles.length;
  row.solved = win >= 0 ? 1 : 0;
  row.score = win >= 0 ? win + 1 : "";
  if (tiles.length !== 6) row.notes.push(`${tiles.length} tiles`);
}

function parseFramed(L, i) {
  const title = /^Framed #(\d+)$/i.exec(L[i]);
  if (title) {
    if (!FRAMED_ROW.test(L[i + 1] || "")) return null;
    const row = baseRow("framed", "native");
    row.puzzleNo = Number(title[1]);
    finishFramed(row, L[i + 1]);
    return { consumed: 2 + urlLinesAfter(L, i + 2, /framed\.wtf/i), row };
  }
  if (!FRAMED_ROW.test(L[i])) return null;
  const row = baseRow("framed", "app");
  finishFramed(row, L[i]);
  return { consumed: 1, row };
}

// ---------------------------------------------------------------------------
// GuessMyArt
// native: `GuessMyArt 1. stu 2026.` / `🎨 5/5 🟩🟩🟩🟩🟩` / `Beat 84% of players`
// app:    `🎨 🟩🟩🟩🟩🟩 - 83%`
// Score = 🟩 count out of the number of drawings.
// ---------------------------------------------------------------------------

const GMA_SQUARES = `[${GRID_GUESSMYART}]+`;

function finishGuessMyArt(row, squares) {
  row.grid = squares;
  row.score = count(squares, "🟩");
  row.maxScore = [...squares].length;
}

function parseGuessMyArt(L, i, ctx) {
  const title = /^GuessMyArt (.+)$/.exec(L[i]);
  if (title) {
    const body = new RegExp(`^🎨 (\\d+)/(\\d+) (${GMA_SQUARES})$`, "u").exec(L[i + 1] || "");
    const beat = /^Beat (\d{1,3})% of players$/.exec(L[i + 2] || "");
    if (!body) return null;
    const row = baseRow("guessmyart", "native");
    row.puzzleDate = parseLooseDate(title[1], ctx.messageDate) || "";
    if (!row.puzzleDate) row.notes.push(`unparsed date "${title[1]}"`);
    finishGuessMyArt(row, body[3]);
    if (Number(body[1]) !== row.score || Number(body[2]) !== row.maxScore) {
      row.notes.push(`header ${body[1]}/${body[2]} != grid ${row.score}/${row.maxScore}`);
    }
    let consumed = 2;
    if (beat) {
      row.pct = Number(beat[1]);
      consumed = 3;
    } else {
      row.notes.push("no beat percentage");
    }
    return { consumed: consumed + urlLinesAfter(L, i + consumed, /guessmyart\.com/i), row };
  }
  const app = new RegExp(
    `^🎨 (?:(\\d+)/(\\d+) )?(${GMA_SQUARES})(?: - (\\d{1,3})%)?$`,
    "u"
  ).exec(L[i]);
  if (!app) return null;
  const row = baseRow("guessmyart", "app");
  finishGuessMyArt(row, app[3]);
  if (app[1] !== undefined) {
    row.notes.push("app format kept the N/M count");
    if (Number(app[1]) !== row.score || Number(app[2]) !== row.maxScore) {
      row.notes.push(`header ${app[1]}/${app[2]} != grid ${row.score}/${row.maxScore}`);
    }
  }
  if (app[4] !== undefined) row.pct = Number(app[4]);
  return { consumed: 1, row };
}

// ---------------------------------------------------------------------------
// Dokle? is no longer read from WhatsApp (the sheet's Dokle column is filled in
// by hand). Its shares are only recognised so they are skipped instead of being
// reported as unparsed noise; no values are extracted.
// native: `Dokle? #13 · 494 km` / `📍 A → B` / `🏆 Dalje od 74 % igrača` / `🚌 🚲 🚶 🚶` rows / url
// app:    `494 km` / `📍 …` / `🏆 …` / rows
// ---------------------------------------------------------------------------

const DOKLE_ROW = new RegExp(`^(?:${PICTO}\\uFE0F? ?)+$`, "u");

function skipDokle(L, i) {
  let k;
  if (/^(?:Dokle|Докле)\??\s+#\d+ [·•] \d+ km$/u.test(L[i])) {
    k = i + 1;
  } else if (/^\d+ km$/.test(L[i]) && /^📍 /u.test(L[i + 1] || "")) {
    k = i + 1;
  } else if (/^https?:\/\/(?:www\.)?dokle\.eu\/?$/i.test(L[i])) {
    return { consumed: 1 };
  } else {
    return null;
  }
  if (/^📍 /u.test(L[k] || "")) k++;
  if (/^🏆 /u.test(L[k] || "")) k++;
  let r = L[k] === "" ? k + 1 : k;
  const rowsStart = r;
  while (r < L.length && L[r] !== "" && DOKLE_ROW.test(L[r])) r++;
  if (r > rowsStart) k = r;
  return { consumed: k - i + urlLinesAfter(L, k, /dokle\.eu/i) };
}

// ---------------------------------------------------------------------------
// Bandle (not in config/games.json, but friends post it)
// native: `Bandle #1537 2/6` / `🟥🟩⬜⬜⬜⬜` / `Found: 62/63 (98.4%)` / `Current Streak: 11 (max 23)` / `#Bandle` / url
// Score = guess that solved it (1-6); `x/6` is a miss.
// ---------------------------------------------------------------------------

function parseBandle(L, i) {
  const title = /^Bandle #(\d+) (\d+|[xX])\/(\d+)$/.exec(L[i]);
  if (!title) return null;
  const grid = new RegExp(`^[${GRID_BANDLE}]+$`, "u").exec(L[i + 1] || "");
  if (!grid) return null;
  const row = baseRow("bandle", "native");
  row.puzzleNo = Number(title[1]);
  row.maxScore = Number(title[3]);
  row.grid = grid[0];
  const solved = /^\d+$/.test(title[2]);
  row.solved = solved ? 1 : 0;
  row.score = solved ? Number(title[2]) : "";
  const win = [...row.grid].indexOf("🟩");
  if (solved && win !== Number(title[2]) - 1) {
    row.notes.push(`header ${title[2]}/${title[3]} != grid`);
  }
  let k = i + 2;
  for (let n = 0; n < 4 && k < L.length; n++) {
    let m;
    if ((m = /^Found: (\d+)\/(\d+) \(([\d.]+)%\)$/.exec(L[k]))) {
      row.extra.found = `${m[1]}/${m[2]}`;
      row.extra.found_pct = m[3];
    } else if ((m = /^Current Streak: (\d+) \(max (\d+)\)$/.exec(L[k]))) {
      row.extra.streak = m[1];
      row.extra.max_streak = m[2];
    } else if (L[k] === "#Bandle") {
      // title tag only
    } else if (/bandle\.app/i.test(L[k])) {
      k++;
      break;
    } else {
      break;
    }
    k++;
  }
  return { consumed: k - i, row };
}

// ---------------------------------------------------------------------------
// TimeGuessr (not in config/games.json, but friends post it)
// native: `TimeGuessr #1250 — 34,843/50,000` / blank / five `1⃣ 🏆6049 - 📅9y - 🌍951.1km` rows
// Friends' locales differ: `🏆6.223 · 📅 1y · 🌍 2564.7km` (dot = thousands separator).
// Score = total points; s1..s5 = round points.
// ---------------------------------------------------------------------------

const TIMEGUESSR_ROUND =
  /^(\d)\u20e3 🏆([\d.,]+) [-·] 📅 ?(\d+)y [-·] 🌍 ?([\d.,]+) ?(km|m)$/u;

function parseTimeguessr(L, i) {
  const title = /^TimeGuessr #(\d+) [—–-] ([\d.,]+)\/([\d.,]+)$/.exec(L[i]);
  if (!title) return null;
  let k = i + 1;
  if (L[k] === "") k++;
  const slots = [];
  const years = [];
  const km = [];
  while (slots.length < 5) {
    const m = TIMEGUESSR_ROUND.exec(L[k] || "");
    if (!m || Number(m[1]) !== slots.length + 1) break;
    slots.push(Number(m[2].replace(/[.,]/g, "")));
    years.push(m[3]);
    const dist = parseFloat(m[4].replace(/,/g, ""));
    km.push(+(m[5] === "m" ? dist / 1000 : dist).toFixed(3));
    k++;
  }
  if (slots.length !== 5) return null;
  const row = baseRow("timeguessr", "native");
  row.puzzleNo = Number(title[1]);
  row.score = Number(title[2].replace(/[.,]/g, ""));
  row.maxScore = Number(title[3].replace(/[.,]/g, ""));
  row.slots = slots;
  row.extra.years_off = years.join("/");
  row.extra.km_off = km.join("/");
  if (sumSlots(slots) !== row.score) {
    row.notes.push(`rounds sum ${sumSlots(slots)} != total ${row.score}`);
  }
  return { consumed: k - i + urlLinesAfter(L, k, /timeguessr\.com/i), row };
}

// ---------------------------------------------------------------------------
// Poople (not in config/games.json, but friends post it)
// native: `Poople #456 6/6` / four-tile rows `🟫⬜⬜⬜` (a stray blank line can split the rows) / `https://poople.io/`
// Score = the N in "N/6" (lower is better; 6 is par), not capped at 6.
// ---------------------------------------------------------------------------

const POOPLE_ROW = /^[🟫⬜]{4}$/u;

function parsePoople(L, i) {
  const title = /^Poople #(\d+) (\d+)\/(\d+)$/.exec(L[i]);
  if (!title) return null;
  const rows = [];
  let k = i + 1;
  while (k < L.length) {
    if (POOPLE_ROW.test(L[k])) {
      rows.push(L[k]);
      k++;
    } else if (L[k] === "" && rows.length && POOPLE_ROW.test(L[k + 1] || "")) {
      k++;
    } else {
      break;
    }
  }
  if (!rows.length) return null;
  const row = baseRow("poople", "native");
  row.puzzleNo = Number(title[1]);
  row.score = Number(title[2]);
  row.grid = rows.join(" / ");
  row.extra.par = title[3];
  row.extra.rows = rows.length;
  row.solved = rows[rows.length - 1] === "🟫🟫🟫🟫" ? 1 : 0;
  return { consumed: k - i + urlLinesAfter(L, k, /poople\.io/i), row };
}

// ---------------------------------------------------------------------------
// Oddling (oddling.io) — seven estimation missions, 100 points each
// native: `oddling. ✦ 2026-11-30` / `242/700 points · 6/7 missions landed` / `🟩⬜⬛⬜🟪🟨⬜` / tagline / url
// app:    `🚀 🟩⬜⬛⬜🟪🟨⬜ - 242/700`
// Tiles: ⬛ no answer, ⬜ <25, 🟦 >=25, 🟩 >=50, 🟪 >=75, 🟨 >=95 points.
// Score = total points (/700).
// ---------------------------------------------------------------------------

const ODDLING_RUN = /^[🟨🟪🟩🟦⬜⬛]{7}$/u;

function finishOddling(row, tiles, total) {
  row.grid = tiles;
  row.score = total;
  row.maxScore = 700;
  row.extra.landed = [...tiles].filter((t) => t !== "⬛").length;
}

function parseOddling(L, i) {
  const title = /^oddling\. ✦ (\d{4}-\d{2}-\d{2})(?: · bonus (\d+))?$/u.exec(L[i]);
  if (title) {
    const points = /^(\d+)\/700 points · (\d)\/7 missions landed$/u.exec(L[i + 1] || "");
    if (!points || !ODDLING_RUN.test(L[i + 2] || "")) return null;
    const row = baseRow("oddling", "native");
    row.puzzleDate = title[1];
    finishOddling(row, L[i + 2], Number(points[1]));
    if (title[2]) row.notes.push(`bonus run ${title[2]}`);
    if (Number(points[2]) !== row.extra.landed) row.notes.push(`landed ${points[2]} != tiles ${row.extra.landed}`);
    let k = i + 3;
    if (/^How far can your estimates fly\?$/u.test(L[k] || "")) k++;
    return { consumed: k - i + urlLinesAfter(L, k, /oddling\.io/i), row };
  }
  const app = /^🚀 ([🟨🟪🟩🟦⬜⬛]{7}) - (\d+)\/700$/u.exec(L[i]);
  if (!app) return null;
  const row = baseRow("oddling", "app");
  finishOddling(row, app[1], Number(app[2]));
  return { consumed: 1, row };
}

// ---------------------------------------------------------------------------
// Farflung (farflung.game) — five country pins, rarer answers travel further
// native: `Farflung #57 · 195/500 km` / `Uncommon · Rare · Miss · Rare · Miss` / `https://farflung.game/s/<token>?e=57`
// app:    `🧭 195/500 km - Uncommon · Rare · Miss · Rare · Miss`
// A `*` after km marks a run with assists; `∞` instead of #N is not the daily.
// Score = km travelled (higher is better), max = the daily edge (500).
// ---------------------------------------------------------------------------

const FARFLUNG_TIERS = ["miss", "common", "well known", "uncommon", "rare", "elusive", "farflung"];

function farflungTiers(text) {
  const parts = text.split(/ [·•] /u).map((p) => p.trim());
  return parts.length && parts.every((p) => FARFLUNG_TIERS.includes(p.toLowerCase())) ? parts : null;
}

function finishFarflung(row, km, edge, stars, tiers) {
  row.score = Number(km.replace(/,/g, ""));
  row.maxScore = Number(edge.replace(/,/g, ""));
  row.extra.tiers = tiers.join(" · ");
  row.extra.misses = tiers.filter((t) => t.toLowerCase() === "miss").length;
  row.slots = [...tiers.map((t) => FARFLUNG_TIERS.indexOf(t.toLowerCase())), "", "", "", "", ""].slice(0, 5);
  if (stars) row.notes.push("assisted run (*)");
  if (tiers.length !== 5) row.notes.push(`${tiers.length} pins`);
}

function parseFarflung(L, i) {
  const title = /^Farflung (?:#(\d+)|(∞)) [·•] ([\d,]+)\/([\d,]+) km(\**)$/u.exec(L[i]);
  if (title) {
    const tiers = farflungTiers(L[i + 1] || "");
    if (!tiers) return null;
    const row = baseRow("farflung", "native");
    if (title[1]) row.puzzleNo = Number(title[1]);
    else row.notes.push("not the daily (∞)");
    finishFarflung(row, title[3], title[4], title[5], tiers);
    return { consumed: 2 + urlLinesAfter(L, i + 2, /farflung\.game/i), row };
  }
  const app = /^🧭 ([\d,]+)\/([\d,]+) km(\**) - (.+)$/u.exec(L[i]);
  if (!app) return null;
  const tiers = farflungTiers(app[4]);
  if (!tiers) return null;
  const row = baseRow("farflung", "app");
  finishFarflung(row, app[1], app[2], app[3], tiers);
  return { consumed: 1, row };
}

const GAME_PARSERS = [
  { id: "centumth", parse: parseCentumth },
  { id: "majority", parse: parseMajority },
  { id: "maptap", parse: parseMaptap },
  { id: "magnitudle", parse: parseMagnitudle },
  { id: "topfive", parse: parseTopfive },
  { id: "trivmount", parse: parseTrivmount },
  { id: "framed", parse: parseFramed },
  { id: "guessmyart", parse: parseGuessMyArt },
  { id: "bandle", parse: parseBandle },
  { id: "timeguessr", parse: parseTimeguessr },
  { id: "poople", parse: parsePoople },
  { id: "oddling", parse: parseOddling },
  { id: "farflung", parse: parseFarflung },
];

// Games whose shares are recognised and skipped: not extracted, not reported.
const IGNORED_SHARES = [{ id: "dokle", skip: skipDokle }];

module.exports = {
  GAME_PARSERS,
  IGNORED_SHARES,
  parseLooseDate,
  parseCentumth,
  parseMajority,
  parseMaptap,
  parseMagnitudle,
  parseTopfive,
  parseTrivmount,
  parseFramed,
  parseGuessMyArt,
  skipDokle,
  parseBandle,
  parseTimeguessr,
  parsePoople,
  parseOddling,
  parseFarflung,
};
