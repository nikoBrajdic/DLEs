/**
 * WhatsApp chat export reader: timestamp variants, multi-line messages,
 * system messages and media placeholders. Knows nothing about games.
 */

const BOM = /^\uFEFF/;
const INVISIBLES = /[\u200e\u200f\u202a-\u202e]/g;

const DATE_PART = String.raw`(\d{1,4}[/.\-]\d{1,2}[/.\-]\d{1,4})\.?`;
const TIME_PART = String.raw`(\d{1,2}[:.]\d{2}(?:[:.]\d{2})?)(?:[\s\u202f\u00a0]*([AaPp]\.?\s?[Mm]\.?))?`;

// iOS / newer exports: `[11/1/26, 12:27:35 AM] Name: text`
const HEADER_BRACKET = new RegExp(
  String.raw`^\[${DATE_PART},?\s+${TIME_PART}\]\s?(.*)$`
);
// Android exports: `11/1/26, 12:27 AM - Name: text`
const HEADER_DASH = new RegExp(
  String.raw`^${DATE_PART},?\s+${TIME_PART}\s+[-\u2013]\s(.*)$`
);

const SYSTEM_PATTERNS = [
  /end-to-end encrypted/i,
  /^\[?System notification\]?$/i,
  /created (?:this )?group/i,
  /^You created/i,
  /added (?:you|.+)$/i,
  / removed .+/i,
  / left$/i,
  / joined using (?:this group's|a group) (?:invite )?link/i,
  /changed the (?:subject|group description|group icon|group settings|this group's icon)/i,
  /changed this group's/i,
  /security code (?:with .+ )?changed/i,
  /changed their phone number/i,
  /is now an admin|are now an admin/i,
  /pinned a message/i,
  /^Messages to this group are now secured/i,
  /turned (?:on|off) disappearing messages/i,
  /missed (?:voice|video) call/i,
];

const MEDIA_PLACEHOLDERS = [
  /<(?:image|video|GIF|audio|sticker|document|contact card|Media|voice message|video note) omitted>/gi,
  /<(?:album message|This message was edited|attached: [^>]*)>/gi,
  /^(?:This message was deleted\.?|You deleted this message\.?|Waiting for this message\.[^\n]*|null)$/i,
  /\bimage omitted\b|\bsticker omitted\b|\bvideo omitted\b|\bGIF omitted\b|\baudio omitted\b/gi,
];

function stripInvisibles(s) {
  return s.replace(INVISIBLES, "");
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

function splitDate(raw) {
  return raw.split(/[/.\-]/).map((p) => p.trim());
}

/**
 * Decide numeric date order for the whole file: "MDY", "DMY" or "YMD".
 * Looks for impossible months first; falls back to the YYYYMM filename hint.
 */
function detectDateOrder(rawDates, monthHint) {
  let a13 = false;
  let b13 = false;
  let ymd = false;
  for (const raw of rawDates) {
    const [a, b] = splitDate(raw);
    if (a.length === 4) {
      ymd = true;
      continue;
    }
    if (Number(a) > 12) a13 = true;
    if (Number(b) > 12) b13 = true;
  }
  if (ymd) return { order: "YMD", reason: "four-digit leading year" };
  if (a13 && !b13) return { order: "DMY", reason: "day > 12 in first field" };
  if (b13 && !a13) return { order: "MDY", reason: "day > 12 in second field" };
  if (monthHint) {
    let firstIsMonth = 0;
    let secondIsMonth = 0;
    for (const raw of rawDates) {
      const [a, b] = splitDate(raw);
      if (Number(a) === monthHint) firstIsMonth++;
      if (Number(b) === monthHint) secondIsMonth++;
    }
    if (firstIsMonth > secondIsMonth) return { order: "MDY", reason: "filename month hint" };
    if (secondIsMonth > firstIsMonth) return { order: "DMY", reason: "filename month hint" };
  }
  return { order: "MDY", reason: "default (ambiguous)" };
}

function toIsoDate(raw, order) {
  const parts = splitDate(raw);
  let y;
  let m;
  let d;
  if (order === "YMD") {
    [y, m, d] = parts;
  } else if (order === "DMY") {
    [d, m, y] = parts;
  } else {
    [m, d, y] = parts;
  }
  let year = Number(y);
  if (y.length <= 2) year += 2000;
  return `${year}-${pad2(Number(m))}-${pad2(Number(d))}`;
}

function toIsoTime(rawTime, meridiem) {
  const [h0, mi, s = "0"] = rawTime.split(/[:.]/);
  let h = Number(h0);
  if (meridiem) {
    const pm = /^p/i.test(meridiem);
    if (h === 12) h = pm ? 12 : 0;
    else if (pm) h += 12;
  }
  return `${pad2(h)}:${pad2(Number(mi))}:${pad2(Number(s))}`;
}

function matchHeader(line) {
  const clean = stripInvisibles(line);
  const m = HEADER_BRACKET.exec(clean) || HEADER_DASH.exec(clean);
  if (!m) return null;
  return { rawDate: m[1], rawTime: m[2], meridiem: m[3] || "", rest: m[4] };
}

function splitSender(rest) {
  const m = /^([^:]{1,120}?): ([\s\S]*)$/.exec(rest) || /^([^:]{1,120}?):$/.exec(rest);
  if (!m) return { sender: null, text: rest };
  // Only the part before the first ": " is tested, so chat text such as
  // "I added it" is never mistaken for a system line.
  if (SYSTEM_PATTERNS.some((re) => re.test(m[1]))) return { sender: null, text: rest };
  const sender = m[1].replace(/^~[\s\u202f\u00a0]*/, "").trim();
  return { sender, text: m[2] ?? "" };
}

/**
 * Remove media/deleted/edited placeholders from a message body. Returns the
 * remaining text lines (original text, untrimmed except for placeholders).
 */
function stripPlaceholders(lines) {
  const out = [];
  for (const line of lines) {
    let s = stripInvisibles(line);
    for (const re of MEDIA_PLACEHOLDERS) s = s.replace(re, "");
    out.push(s.replace(/[ \t]+$/, ""));
  }
  return out;
}

/**
 * @param {string} text full export text
 * @param {{monthHint?: number}} [opts]
 */
function parseExport(text, opts = {}) {
  const lines = text.replace(BOM, "").replace(/\r\n?/g, "\n").split("\n");
  const headers = lines.map((l) => matchHeader(l));
  const order = detectDateOrder(
    headers.filter(Boolean).map((h) => h.rawDate),
    opts.monthHint
  );

  const messages = [];
  const preamble = [];
  let current = null;
  lines.forEach((line, idx) => {
    const h = headers[idx];
    if (h) {
      const { sender, text: body } = splitSender(h.rest);
      current = {
        lineStart: idx + 1,
        lineEnd: idx + 1,
        date: toIsoDate(h.rawDate, order.order),
        time: toIsoTime(h.rawTime, h.meridiem),
        sender,
        system: sender === null,
        rawLines: [body],
      };
      messages.push(current);
    } else if (current) {
      current.rawLines.push(line);
      current.lineEnd = idx + 1;
    } else if (line.trim()) {
      preamble.push({ line: idx + 1, text: line });
    }
  });

  for (const msg of messages) {
    while (msg.rawLines.length > 1 && !msg.rawLines[msg.rawLines.length - 1].trim()) {
      msg.rawLines.pop();
    }
    msg.bodyLines = stripPlaceholders(msg.rawLines);
    msg.mediaOnly = !msg.system && msg.bodyLines.every((l) => !l.trim());
  }

  return { messages, preamble, dateOrder: order };
}

module.exports = { parseExport, matchHeader, detectDateOrder, toIsoDate, toIsoTime };
