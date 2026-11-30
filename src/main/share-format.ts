/**
 * Compact WhatsApp share lines — no game titles, #NN, subjects, or URLs.
 *
 * Target shape (comments added later under each block in wrap-up):
 *
 *   🎯 96 | 🔵 85 | 🟢 58 | 🟡 22 | ❌ - 261/490
 *
 *   ⭐⭐☆⭐☆ - 61% crowd sync
 *
 *   100🎯 90🎉 97🔥 85🌟 63🤨 - 828
 *
 *   🟥… 80
 *   …
 *   Overall Score 412
 *
 *   🟥🟧🟨🟩🟦
 *
 *   🟧🟧🟧🟧🟧🟧🟧🟧🟧🟧🟧🟧
 *
 *   🎥 🟥 🟩 ⬛ ⬛ ⬛ ⬛
 *
 *   🎨 🟩🟩🟩🟥🟩 - 44%
 *
 *   803 km
 *   📍 Vukovar → Primošten
 *   🏆 Dalje od 95 % igrača
 *
 *   🚌 🚲 🚗 🚌
 *   🚌 🚌 🚌 🚌
 *
 *   🚀 🟩⬜⬛⬜🟪🟨⬜ - 242/700
 *
 *   🧭 195/500 km - Uncommon · Rare · Miss · Rare · Miss
 */

/**
 * Dispatch only — each game has its own formatter below.
 * Shared helpers are limited to stripUrls / normalizedLines (no score logic).
 */
export function sanitizeShare(gameId: string, raw: string): string {
  const text = raw.replace(/\r\n/g, "\n").trim();
  if (!text) return text;

  switch (gameId) {
    case "centumth":
      return sanitizeCentumth(text);
    case "majority":
      return sanitizeMajority(text);
    case "maptap":
      return sanitizeMaptap(text);
    case "magnitudle":
      return sanitizeMagnitudle(text);
    case "topfive":
      return sanitizeTopfive(text);
    case "trivmount":
      return sanitizeTrivmount(text);
    case "framed":
      return sanitizeFramed(text);
    case "guessmyart":
      return sanitizeGuessMyArt(text);
    case "dokle":
      return sanitizeDokle(text);
    case "oddling":
      return sanitizeOddling(text);
    case "farflung":
      return sanitizeFarflung(text);
    default:
      // Unknown game: do not invent score parsing — only strip URLs.
      return stripUrls(text);
  }
}

function stripUrls(s: string): string {
  return s
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/\bwww\.[^\s]+/gi, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function normalizedLines(text: string): string[] {
  return stripUrls(text)
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
}

/** `🎯 96 | … | ❌ - 261/490` */
function sanitizeCentumth(text: string): string {
  const lines = normalizedLines(text);

  let ranks = "";
  let total = "";
  for (const line of lines) {
    if (/^Centumth\b/i.test(line)) continue;
    const t = line.match(/(\d+)\s*\/\s*490/);
    if (t) total = `${t[1]}/490`;
    if (line.includes("|") || /[🎯🔵🟢🟡🟠💡❌]/u.test(line)) {
      ranks = line.replace(/^Centumth\b[^\n]*/i, "").trim();
    }
  }
  if (ranks && total) {
    // avoid duplicating " - 237/490" if ranks already ends with it
    if (/\d+\s*\/\s*490\s*$/.test(ranks)) return ranks;
    return `${ranks} - ${total}`;
  }
  if (ranks) return ranks;
  if (total) return total;
  return stripUrls(text);
}

/**
 * `⭐⭐☆⭐☆ - 61% crowd sync` (all-empty ☆☆☆☆☆ + 0/5 is valid).
 * Must be idempotent: day-state reload re-runs sanitize on the compact line
 * `☆☆☆☆☆ - 6% crowd sync` — stars and % share one line with digits.
 */
function sanitizeMajority(text: string): string {
  const lines = normalizedLines(text);

  let stars = "";
  let sync = "";
  for (const line of lines) {
    if (/^Majority\b/i.test(line)) continue;
    const starRun = line.match(/[⭐☆★]+/u);
    if (starRun) {
      stars = starRun[0].replace(/★/g, "⭐");
    }
    const m = line.match(/(\d+)\s*%\s*crowd sync/i);
    if (m) sync = `${m[1]}% crowd sync`;
  }
  if (stars && sync) return `${stars} - ${sync}`;
  if (stars) return stars;
  if (sync) return sync;
  return stripUrls(text);
}

/** `100🎯 90🎉 … - 828` */
function sanitizeMaptap(text: string): string {
  let s = stripUrls(text);
  s = s
    .replace(/\bwww\.maptap\.gg\b/gi, "")
    .replace(/\bmaptap\.gg\b/gi, "")
    .replace(
      /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2}\b/gi,
      ""
    )
    .replace(/Final score:\s*/i, "")
    .replace(/\s{2,}/g, " ")
    .trim();

  const scoreMatch = s.match(/(\d+)\s*$/);
  const score = scoreMatch ? scoreMatch[1] : "";
  let emos = s;
  if (scoreMatch) emos = s.slice(0, scoreMatch.index).trim();
  emos = emos.replace(/[-–—]\s*$/, "").trim();
  if (emos && score) return `${emos} - ${score}`;
  return s;
}

/**
 * Magnitudle / Size It Up dedicated formatter.
 * Live share (2026): `Magnitudle — …` + puzzle + `Score: 383/500` + `🟥⬜… N` rows.
 * Legacy: `Size It Up` + bars + `Overall Score N`.
 * Must use the `u` flag on emoji classes — without it astral matches falsely.
 */
function sanitizeMagnitudle(text: string): string {
  const lines = normalizedLines(text).filter(
    (l) => !/^Size It Up\b/i.test(l) && !/^Magnitudle\b/i.test(l)
  );

  const bars: string[] = [];
  let overall = "";
  for (const line of lines) {
    // Legacy total line.
    let o = line.match(/^Overall Score\s+([\d,]+)\s*$/i);
    if (o) {
      overall = `Overall Score ${o[1].replace(/,/g, "")}`;
      continue;
    }
    // Current Magnitudle share payload (`buildGameSharePayload`).
    o = line.match(/^Score:\s*([\d,]+)\s*(?:\/\s*([\d,]+))?\s*$/i);
    if (o) {
      const got = o[1].replace(/,/g, "");
      const max = o[2]?.replace(/,/g, "");
      overall = max ? `Score: ${got}/${max}` : `Overall Score ${got}`;
      continue;
    }
    // Round rows only: red/white squares + trailing score.
    if (/^[🟥⬜]+(?:\s+\d+)\s*$/u.test(line)) {
      bars.push(line.replace(/\s+/g, " ").trim());
      continue;
    }
  }

  // Recover total for day-state rows that only kept the bars.
  if (!overall && bars.length) {
    const sum = bars.reduce((acc, line) => {
      const m = line.match(/(\d+)\s*$/);
      return acc + (m ? Number(m[1]) : 0);
    }, 0);
    if (sum > 0) overall = `Overall Score ${sum}`;
  }

  const out = [...bars];
  if (overall) out.push(overall);
  return out.join("\n") || stripUrls(text);
}

/** Just the emoji grid. */
function sanitizeTopfive(text: string): string {
  const lines = normalizedLines(text).filter((l) => !/^Top 5\b/i.test(l));

  const grid = lines.find(
    (l) => /^[🟥🟧🟨🟩🟦⬜⬛]+$/u.test(l.replace(/\s+/g, ""))
  );
  if (grid) return grid.replace(/[^🟥🟧🟨🟩🟦⬜⬛]/gu, "");
  const any = lines.find((l) => /[🟥🟧🟨🟩🟦⬜]/u.test(l) && !/\d/.test(l));
  return any ? any.replace(/[^🟥🟧🟨🟩🟦⬜⬛]/gu, "") : stripUrls(text);
}

/** Climb bars only (drop Trivmount # / SUMMIT / URL). */
function sanitizeTrivmount(text: string): string {
  for (const line of normalizedLines(text)) {
    if (/[🟧🟥⬛]/u.test(line) && !/Trivmount/i.test(line)) {
      const bars = line.replace(/[^🟧🟥⬛]/gu, "");
      if (bars.length >= 3) return bars;
    }
    const bars = line.match(/[🟧🟥⬛]+/u);
    if (bars) return bars[0];
  }
  return stripUrls(text);
}

/** `🎥 🟥 🟩 ⬛ ⬛ ⬛ ⬛` (drop FRAMED #N + URL). */
function sanitizeFramed(text: string): string {
  const lines = normalizedLines(text).filter((l) => !/^FRAMED\b/i.test(l));
  for (const line of lines) {
    if (/🎥/u.test(line) || /[🟥🟩⬛]/u.test(line)) {
      const cleaned = line
        .replace(/FRAMED\s*#\d+/i, "")
        .replace(/[^🎥🟥🟩⬛\s]/gu, "")
        .replace(/\s+/g, " ")
        .trim();
      if (cleaned) return cleaned;
    }
  }
  return stripUrls(text);
}

/** `🎨 🟩🟩🟩🟥🟩 - 44%` (drop X/5 and “Beat … of players”). */
function sanitizeGuessMyArt(text: string): string {
  const lines = normalizedLines(text).filter(
    (l) => !/^GuessMyArt\b/i.test(l) && !/^https?:\/\//i.test(l)
  );
  const art = lines.find(
    (l) => /🎨/u.test(l) || /[🟩🟨🟧🟥⬜⬛]/u.test(l) || /\d+\s*\/\s*\d+/.test(l)
  );
  const beatLine = lines.find((l) => /Beat\s+\d+%/i.test(l) || /\d+\s*%/.test(l));
  const beat =
    beatLine?.match(/Beat\s+(\d+)\s*%/i)?.[1] ??
    beatLine?.match(/(\d+)\s*%/)?.[1] ??
    art?.match(/-\s*(\d+)\s*%/)?.[1] ??
    null;

  let squares = "";
  if (art) {
    squares = (art.match(/[🟩🟨🟧🟥⬜⬛]+/gu) || []).join("");
  }
  if (!squares) {
    for (const line of lines) {
      const m = line.match(/[🟩🟨🟧🟥⬜⬛]+/gu);
      if (m) {
        squares = m.join("");
        break;
      }
    }
  }

  if (squares && beat) return `🎨 ${squares} - ${beat}%`;
  if (squares) return `🎨 ${squares}`;
  if (beat) return `🎨 - ${beat}%`;
  return stripUrls(text);
}

/**
 * Keep km, route, full trophy line, and emoji rows.
 * Drops Dokle #N title, finish badges (🏁/🙃), and URL.
 */
function sanitizeDokle(text: string): string {
  const lines = normalizedLines(text);
  let km = "";
  let route = "";
  let trophy = "";
  const rows: string[] = [];

  for (const line of lines) {
    if (/^Dokle/i.test(line) || /^Докле/i.test(line)) {
      const m = line.match(/(\d+)\s*km/i);
      if (m) km = `${m[1]} km`;
      continue;
    }
    if (/^\d+\s*km\b/i.test(line) && !/📍/u.test(line) && !/→/.test(line)) {
      const m = line.match(/^(\d+)\s*km/i);
      if (m) km = `${m[1]} km`;
      continue;
    }
    if (/^📍/u.test(line) || /→/.test(line)) {
      route = line
        .replace(/[🏁🙃]/gu, "")
        .replace(/\s+/g, " ")
        .trim();
      if (!/^📍/u.test(route) && /→/.test(route)) {
        route = `📍 ${route}`;
      }
      continue;
    }
    if (/🏆/u.test(line) || /Dalje od/i.test(line)) {
      trophy = line.replace(/\s+/g, " ").trim();
      if (!/^🏆/u.test(trophy)) trophy = `🏆 ${trophy}`;
      continue;
    }
    const compact = line.replace(/\s+/g, "");
    if (
      compact.length > 0 &&
      !/[A-Za-zÀ-žА-я0-9%#./:]/.test(line) &&
      !/^https?:/i.test(line)
    ) {
      rows.push(line.replace(/\s+/g, " ").trim());
    }
  }

  const out: string[] = [];
  if (km) out.push(km);
  if (route) out.push(route);
  if (trophy) out.push(trophy);
  if (rows.length) {
    if (out.length) out.push("");
    out.push(...rows);
  }
  return out.join("\n") || stripUrls(text);
}

const ODDLING_TILES = "🟨🟪🟩🟦⬜⬛";

/**
 * Oddling: `🚀 🟩⬜⬛⬜🟪🟨⬜ - 242/700` — one tile per mission (⬛ no answer,
 * ⬜ <25, 🟦 ≥25, 🟩 ≥50, 🟪 ≥75, 🟨 ≥95 points of 100) and the total.
 * Drops the `oddling. ✦ DATE` title, the missions-landed line, tagline and URL.
 * Idempotent on its own compact line.
 */
function sanitizeOddling(text: string): string {
  const lines = normalizedLines(text).map((l) => l.replace(/\uFE0F/g, ""));
  const tileRun = new RegExp(`^[${ODDLING_TILES}]{7}$`, "u");
  let tiles = "";
  let total = "";
  for (const line of lines) {
    const t = line.match(/(\d+)\s*\/\s*700\b/);
    if (t && !total) total = `${t[1]}/700`;
    const compact = line.replace(/^🚀\s*/u, "").replace(/\s+-\s+\d+\s*\/\s*700.*$/, "");
    const bare = compact.replace(/\s+/g, "");
    if (!tiles && tileRun.test(bare)) tiles = bare;
  }
  if (tiles && total) return `🚀 ${tiles} - ${total}`;
  if (tiles) return `🚀 ${tiles}`;
  if (total) return `🚀 ${total}`;
  return stripUrls(text);
}

const FARFLUNG_TIERS = ["miss", "common", "well known", "uncommon", "rare", "elusive", "farflung"];

/**
 * Farflung: `🧭 195/500 km - Uncommon · Rare · Miss · Rare · Miss` — distance
 * over the daily edge, then each pin's rarity. A trailing `*` on the km marks
 * a run with assists and is kept. Drops `Farflung #N`, the share link and URL.
 * Idempotent on its own compact line.
 */
function sanitizeFarflung(text: string): string {
  const lines = normalizedLines(text);
  let km = "";
  let tiers = "";
  for (const line of lines) {
    const m = line.match(/(\d[\d,]*)\s*\/\s*(\d[\d,]*)\s*km(\**)/i);
    if (m && !km) km = `${m[1].replace(/,/g, "")}/${m[2].replace(/,/g, "")} km${m[3]}`;
    const rest = (m ? line.slice(m.index! + m[0].length) : line).replace(/^\s*[-–—]\s*/, "");
    const parts = rest.split(/\s*[·•]\s*/).map((p) => p.trim()).filter(Boolean);
    if (
      !tiers &&
      parts.length > 0 &&
      parts.every((p) => FARFLUNG_TIERS.includes(p.toLowerCase()))
    ) {
      tiers = parts.join(" · ");
    }
  }
  if (km && tiers) return `🧭 ${km} - ${tiers}`;
  if (km) return `🧭 ${km}`;
  if (tiers) return `🧭 ${tiers}`;
  return stripUrls(text);
}

/**
 * True when clipboard looks like our multi-game WhatsApp paste (do not re-ingest).
 * Must NOT flag a single game's share:
 * - Magnitudle "Overall Score" + bars
 * - Majority alone: stars + "% crowd sync" (both used to fire; keep ONE Majority signal)
 */
export function looksLikeWhatsAppWrapup(text: string): boolean {
  // One signature per game family — not per glyph.
  const families = [
    /(?:Overall Score\s+[\d,]+|^Score:\s*[\d,]+)/im, // magnitudle
    /%\s*crowd sync/i, // majority (covers ☆☆☆☆☆ + 0/5 as well)
    /🎥/u, // framed
    /🎨/u, // guessmyart
    /🎯.*\|/u, // centumth
    /\d+🎯/, // maptap
    /^[🟥🟧🟨🟩🟦]+$/mu, // topfive
    /^[🟧🟥⬛]{6,}$/mu, // trivmount
    /(?:^Dokle|^Докле|📍\s*.+→)/imu, // dokle
    /\d+\s*\/\s*700\b/, // oddling
    /\d+\s*\/\s*\d+\s*km\b/i, // farflung
  ];
  const hits = families.filter((re) => re.test(text)).length;
  if (hits >= 2) return true;

  const blocks = text
    .replace(/\r\n/g, "\n")
    .split(/\n\s*\n/)
    .map((b) => b.trim())
    .filter(Boolean);
  // Three+ separate score blocks is almost certainly a wrap-up paste.
  const glyphBlocks = blocks.filter((b) =>
    /[🟥🟧🟨🟩🟦⬜⬛⭐☆🎯🔥🎥🎨]/u.test(b)
  );
  return blocks.length >= 3 && glyphBlocks.length >= 3;
}
