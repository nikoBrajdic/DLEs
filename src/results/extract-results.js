/**
 * Turns parsed WhatsApp messages into result rows: runs the per-game parsers
 * over each message, attaches free-text comments, reports leftovers that look
 * like results, resolves puzzle dates and flags duplicates.
 */

const { GAME_PARSERS, IGNORED_SHARES } = require("./game-parsers");

const RESULT_GLYPHS = /[🟥🟧🟨🟩🟦🟪🟫⬛⬜🟢🟠🟡🔵🎯⭐☆★🎥🎨📍🏆🥇🥈🥉]/u;

// Share URLs the games append to their text. Used to split glued-together
// pastes and to spot a leftover bare share URL.
const KNOWN_SHARE_URL = String.raw`https?://(?:www\.)?(?:centumth\.com|majoritygame\.com|trivmount\.com|framed\.wtf|guessmyart\.com|dokle\.eu|bandle\.app|poople\.io|timeguessr\.com|magnitudle\.com/size-it-up|topfivetrivia\.com/\?utm_medium=share|maptap\.gg|farflung\.game|oddling\.io)`;
const GLUED_AFTER_URL = new RegExp(`(${KNOWN_SHARE_URL})(?=\\p{L})`, "giu");
const BARE_SHARE_URL = new RegExp(`^${KNOWN_SHARE_URL}/?$`, "i");
const URL_TOKEN = /\s*(https?:\/\/\S+)\s*/;

// First line of a result we recognise by title but that no parser accepted.
const GAME_TITLES = new RegExp(
  [
    String.raw`^Centumth [A-Za-z]{3,9}\.? \d{1,2},? \d{4}`,
    String.raw`^Majority #\d+`,
    String.raw`^(?:www\.)?maptap\.gg\b`,
    String.raw`^Size It Up$`,
    String.raw`^Magnitudle ?[—–-]`,
    String.raw`^Top 5 .+\(#\d+\)`,
    String.raw`^Trivmount #\d+`,
    String.raw`^Framed #\d+`,
    String.raw`^GuessMyArt \d`,
    String.raw`^Bandle #\d+`,
    String.raw`^TimeGuessr #\d+`,
    String.raw`^Poople #\d+`,
    String.raw`^oddling\. ✦`,
    String.raw`^Farflung (?:#\d+|∞)`,
  ].join("|"),
  "i"
);
// Detection only (for the unparsed log): a short capitalised title + #N + score,
// or "Wordle 1,234 3/6", looks like a daily share from a game we do not parse.
const UNKNOWN_SHARE_SHAPES = [
  /^[A-Z][\w'?!.]*(?: [A-Z]?[\w'?!.]+)? #\d[\d,]* (?:[\dX]\/\d+|[—–-] .+)$/,
  /^[A-Z][A-Za-z]+ [\d,]{3,} [X1-6]\/\d$/,
];

function normLine(line) {
  return line
    .replace(/\uFE0F/g, "")
    .replace(/[\u00a0\u202f]/g, " ")
    .replace(/[ \t]+/g, " ")
    .trim();
}

function looksLikeResult(normalised, hasBlocks) {
  return (
    RESULT_GLYPHS.test(normalised) ||
    GAME_TITLES.test(normalised) ||
    (!hasBlocks && BARE_SHARE_URL.test(normalised)) ||
    UNKNOWN_SHARE_SHAPES.some((re) => re.test(normalised))
  );
}

/**
 * Scan one message body. Returns blocks (parsed results), leftover text lines
 * and the fragments among them that look like results we failed to parse.
 */
function expandLines(bodyLines) {
  const entries = [];
  bodyLines.forEach((line, orig) => {
    const parts = line.replace(GLUED_AFTER_URL, "$1\n").split("\n");
    for (const part of parts) {
      // Isolate URLs that share a line with other text (before, after or between).
      let rest = part;
      let m;
      while ((m = URL_TOKEN.exec(rest)) && rest.trim() !== m[1]) {
        const before = rest.slice(0, m.index);
        if (before.trim()) entries.push({ text: before, orig });
        entries.push({ text: m[1], orig });
        rest = rest.slice(m.index + m[0].length);
        if (!rest.trim()) {
          rest = "";
          break;
        }
      }
      if (rest || !part) entries.push({ text: rest, orig });
    }
  });
  return entries;
}

function scanMessage(bodyLines, ctx) {
  const entries = expandLines(bodyLines);
  const L = entries.map((e) => normLine(e.text));
  const origOf = (from, to) => [...new Set(entries.slice(from, to).map((e) => e.orig))];
  const blocks = [];
  const leftovers = [];
  const ignoredShares = [];
  const ignoredSpans = [];
  let i = 0;
  while (i < L.length) {
    if (L[i] === "") {
      i++;
      continue;
    }
    const hits = [];
    for (const p of GAME_PARSERS) {
      const result = p.parse(L, i, ctx);
      if (result) hits.push({ id: p.id, result });
    }
    if (!hits.length) {
      const ignored = IGNORED_SHARES.map((g) => ({ id: g.id, result: g.skip(L, i) })).find((g) => g.result);
      if (ignored) {
        ignoredShares.push(ignored.id);
        ignoredSpans.push({ start: i, end: i + ignored.result.consumed });
        i += ignored.result.consumed;
        continue;
      }
      leftovers.push({ idx: i, text: L[i] });
      i++;
      continue;
    }
    const { result } = hits[0];
    if (hits.length > 1) {
      result.row.notes.push(`ambiguous anchor: ${hits.map((h) => h.id).join(" vs ")}`);
    }
    const end = i + result.consumed;
    let rawEnd = end;
    while (rawEnd > i + 1 && L[rawEnd - 1] === "") rawEnd--;
    blocks.push({
      start: i,
      end,
      row: result.row,
      raw: origOf(i, rawEnd)
        .map((o) => bodyLines[o])
        .join("\n"),
      origStart: entries[i].orig,
    });
    i = end;
  }

  attachComments(blocks, leftovers, ignoredSpans);

  const fragments = [];
  let run = [];
  const flush = () => {
    if (run.length && run.some((l) => looksLikeResult(l.text, blocks.length > 0))) {
      const lines = run.map((l) => l.text);
      const shaped = lines.find((l) => UNKNOWN_SHARE_SHAPES.some((re) => re.test(l)));
      fragments.push({
        startIdx: entries[run[0].idx].orig,
        lines,
        unknownGame: shaped ? shaped.split(/ #| \d/)[0] : "",
      });
    }
    run = [];
  };
  for (const l of leftovers) {
    if (run.length && l.idx !== run[run.length - 1].idx + 1) flush();
    run.push(l);
  }
  flush();

  return { blocks, leftovers, fragments, ignoredShares };
}

function attachComments(blocks, leftovers, ignoredSpans = []) {
  if (!blocks.length) return;
  const owners = [...blocks, ...ignoredSpans.map((b) => ({ ...b, ignored: true }))].sort((a, b) => a.start - b.start);
  for (const l of leftovers) {
    let owner = owners[0];
    for (const b of owners) {
      if (b.end <= l.idx) owner = b;
    }
    if (owner.ignored) continue;
    owner.comments = owner.comments || [];
    owner.comments.push(l.text);
  }
}

function ordinal(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86400000);
}

function fromOrdinal(n) {
  const d = new Date(n * 86400000);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(
    d.getUTCDate()
  ).padStart(2, "0")}`;
}

/**
 * Games with one continuous counter that does not reset at midnight. The
 * anchor is a known puzzle number and the day it was played, which fixes the
 * date of every other number (Timeguessr #1267 was 2026-11-18).
 */
const FIXED_ANCHORS = {
  timeguessr: { puzzleNo: 1267, date: "2026-11-18" },
};

/**
 * Timeguessr takes the date its fixed anchor implies. Otherwise prefer the date printed in the share, then the date
 * implied by the puzzle number, then the message date. Puzzle numbers are calibrated on the file's
 * own messages: an offset (message day minus puzzle number) seen at least 3
 * times and by 25% of the game's numbered rows is trusted. A game may have
 * several (a game renumbered mid-month); late posts stay a minority.
 * Each row uses the trusted offset that lands closest to its message date,
 * within 3 days.
 */
function resolveDates(rows) {
  const offsetsByGame = new Map();
  const tallies = new Map();
  for (const r of rows) {
    if (r.puzzleNo === "" || r.puzzleDate) continue;
    const tally = tallies.get(r.game) || new Map();
    const o = ordinal(r.messageDate) - r.puzzleNo;
    tally.set(o, (tally.get(o) || 0) + 1);
    tallies.set(r.game, tally);
  }
  for (const [game, tally] of tallies) {
    const total = [...tally.values()].reduce((a, b) => a + b, 0);
    offsetsByGame.set(
      game,
      [...tally.entries()].filter(([, n]) => n >= 3 && n >= total * 0.25).map(([o]) => o)
    );
  }

  for (const r of rows) {
    const offsets = offsetsByGame.get(r.game) || [];
    const viaNumber = r.puzzleNo === "" || r.puzzleDate
      ? null
      : offsets
          .map((o) => o + r.puzzleNo)
          .sort((a, b) => Math.abs(a - ordinal(r.messageDate)) - Math.abs(b - ordinal(r.messageDate)))[0];
    const anchor = FIXED_ANCHORS[r.game];
    if (anchor && r.puzzleNo !== "") {
      r.date = fromOrdinal(ordinal(anchor.date) + (r.puzzleNo - anchor.puzzleNo));
      r.dateSource = "puzzle_no";
    } else if (r.puzzleDate) {
      r.date = r.puzzleDate;
      r.dateSource = "puzzle_date";
    } else if (viaNumber !== null && viaNumber !== undefined && Math.abs(viaNumber - ordinal(r.messageDate)) <= 3) {
      r.date = fromOrdinal(viaNumber);
      r.dateSource = "puzzle_no";
    } else {
      r.date = r.messageDate;
      r.dateSource = "message";
    }
    const delta = ordinal(r.messageDate) - ordinal(r.date);
    if (delta !== 0) {
      r.notes.push(
        delta > 0
          ? `posted ${delta}d after puzzle day (message ${r.messageDate})`
          : `posted ${-delta}d before puzzle day (message ${r.messageDate})`
      );
    }
  }
}

function markDuplicates(rows) {
  const groups = new Map();
  for (const r of rows) {
    const key = `${r.person}\u0000${r.game}\u0000${r.date}`;
    const list = groups.get(key) || [];
    list.push(r);
    groups.set(key, list);
  }
  const dupGroups = [];
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    list.forEach((r, n) => {
      r.dup = `${n + 1}/${list.length}`;
    });
    dupGroups.push(list);
  }
  return dupGroups;
}

const GAME_ORDER = GAME_PARSERS.map((p) => p.id);

/**
 * @param {{messages: any[]}} parsed output of parseExport
 * @param {{you?: string, aliases?: Record<string,string>}} [opts]
 */
function extractAll(parsed, opts = {}) {
  const you = opts.you || "Niko Brajdić";
  const aliases = opts.aliases || {};
  const rows = [];
  const unparsed = [];
  const stats = {
    messages: parsed.messages.length,
    system: 0,
    mediaOnly: 0,
    chatOnly: 0,
    withResults: 0,
    unparsedMessages: 0,
    unparsedFragments: 0,
    ignored: {},
  };

  parsed.messages.forEach((msg, order) => {
    if (msg.system) {
      stats.system++;
      return;
    }
    if (msg.mediaOnly) {
      stats.mediaOnly++;
      return;
    }
    const named = msg.sender === "You" ? you : msg.sender;
    const person = aliases[named] || named;
    const { blocks, leftovers, fragments, ignoredShares } = scanMessage(msg.bodyLines, {
      messageDate: msg.date,
    });
    for (const b of blocks) {
      const r = b.row;
      rows.push({
        ...r,
        person,
        messageDate: msg.date,
        time: msg.time,
        raw: b.raw,
        comment: [r.leadingText, ...(b.comments || [])].filter(Boolean).join("\n"),
        sourceLine: msg.lineStart + b.origStart,
        order,
        notes: [...r.notes],
        dup: "",
      });
    }

    for (const id of ignoredShares) stats.ignored[id] = (stats.ignored[id] || 0) + 1;
    if (blocks.length) stats.withResults++;
    else if (!fragments.length && !ignoredShares.length) stats.chatOnly++;
    if (fragments.length) {
      if (!blocks.length) stats.unparsedMessages++;
      for (const f of fragments) {
        stats.unparsedFragments++;
        unparsed.push({
          person,
          date: msg.date,
          time: msg.time,
          line: msg.lineStart + f.startIdx,
          reason: blocks.length
            ? "result-like text next to parsed results"
            : "message has result-like text but no parser matched",
          text: f.lines.join("\n"),
          unknownGame: f.unknownGame,
        });
      }
    }
  });

  resolveDates(rows);
  rows.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a.person.localeCompare(b.person) ||
      GAME_ORDER.indexOf(a.game) - GAME_ORDER.indexOf(b.game) ||
      a.order - b.order
  );
  const dupGroups = markDuplicates(rows);
  return { rows, unparsed, stats, dupGroups };
}

module.exports = { extractAll, scanMessage, normLine, looksLikeResult, GAME_ORDER };
