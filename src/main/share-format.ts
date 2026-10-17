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
    default:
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

/** `🎯 96 | … | ❌ - 261/490` */
function sanitizeCentumth(text: string): string {
  const lines = stripUrls(text)
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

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

/** `⭐⭐☆⭐☆ - 61% crowd sync` */
function sanitizeMajority(text: string): string {
  const lines = stripUrls(text)
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  let stars = "";
  let sync = "";
  for (const line of lines) {
    if (/^Majority\b/i.test(line)) continue;
    if (/[⭐☆★]/u.test(line) && !/\d/.test(line.replace(/[⭐☆★\s]/gu, ""))) {
      stars = line.replace(/[^⭐☆★]/gu, "");
      stars = stars.replace(/★/g, "⭐");
    } else if (/[⭐☆]/u.test(line) && line.length <= 12) {
      stars = line.replace(/[^⭐☆]/gu, "");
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
 * Magnitudle round bars are `🟥⬜… N` then `Overall Score N`.
 * Must use the `u` flag — without it, astral emoji classes falsely match 🟢 etc.
 * and wrap-up pastes get sucked into Size It Up.
 */
function sanitizeMagnitudle(text: string): string {
  const lines = stripUrls(text)
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .filter((l) => !/^Size It Up\b/i.test(l));

  const bars: string[] = [];
  let overall = "";
  for (const line of lines) {
    const o = line.match(/^Overall Score\s+(\d+)\s*$/i);
    if (o) {
      overall = `Overall Score ${o[1]}`;
      continue;
    }
    // Round rows only: red/white squares + trailing score (not Top5 / Trivmount grids).
    if (/^[🟥⬜]+(?:\s+\d+)\s*$/u.test(line)) {
      bars.push(line);
    }
  }
  const out = [...bars];
  if (overall) out.push(overall);
  return out.join("\n") || stripUrls(text);
}

/** Just the emoji grid. */
function sanitizeTopfive(text: string): string {
  const lines = stripUrls(text)
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .filter((l) => !/^Top 5\b/i.test(l));

  const grid = lines.find(
    (l) => /^[🟥🟧🟨🟩🟦⬜⬛]+$/u.test(l.replace(/\s+/g, ""))
  );
  if (grid) return grid.replace(/[^🟥🟧🟨🟩🟦⬜⬛]/gu, "");
  const any = lines.find((l) => /[🟥🟧🟨🟩🟦⬜]/u.test(l) && !/\d/.test(l));
  return any ? any.replace(/[^🟥🟧🟨🟩🟦⬜⬛]/gu, "") : stripUrls(text);
}

/** Climb bars only (drop Trivmount # / SUMMIT / URL). */
function sanitizeTrivmount(text: string): string {
  const lines = stripUrls(text)
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  for (const line of lines) {
    if (/[🟧🟥⬛]/u.test(line) && !/Trivmount/i.test(line)) {
      const bars = line.replace(/[^🟧🟥⬛]/gu, "");
      if (bars.length >= 3) return bars;
    }
    const bars = line.match(/[🟧🟥⬛]+/u);
    if (bars) return bars[0];
  }
  return stripUrls(text);
}

/**
 * Build the full WhatsApp paste from per-game sanitized blocks + comments.
 */
export function buildWhatsAppWrapup(
  sections: Array<{ shareText: string | null; comment: string }>
): string {
  const blocks: string[] = [];
  for (const s of sections) {
    const body = (s.shareText || "").trim();
    if (!body) continue;
    const comment = (s.comment || "").trim();
    blocks.push(comment ? `${body}\n${comment}` : body);
  }
  return blocks.join("\n\n") + (blocks.length ? "\n" : "");
}

/** True when clipboard looks like our multi-game WhatsApp paste (donot re-ingest). */
export function looksLikeWhatsAppWrapup(text: string): boolean {
  const blocks = text
    .replace(/\r\n/g, "\n")
    .split(/\n\s*\n/)
    .map((b) => b.trim())
    .filter(Boolean);
  if (blocks.length < 2) return false;
  // Heuristic: 2+ blank-separated score blocks, often with Overall Score somewhere.
  return (
    blocks.length >= 2 &&
    (/Overall Score\s+\d+/i.test(text) ||
      blocks.filter((b) => /[🟥🟧🟨🟩🟦⬜⬛⭐☆🎯🔥]/u.test(b)).length >= 2)
  );
}

/** Illustrative full-day paste (comments optional under each block). */
export const EXAMPLE_WHATSAPP_WRAPUP = `🎯 96 | 🔵 85 | 🟢 58 | 🟡 22 | ❌ - 261/490
felt lucky on the deep cuts

⭐⭐☆⭐☆ - 61% crowd sync

100🎯 90🎉 97🔥 85🌟 63🤨 - 828

🟥🟥🟥🟥⬜ 80
🟥🟥🟥⬜⬜ 62
🟥🟥🟥🟥🟥 95
🟥🟥🟥🟥⬜ 78
🟥🟥🟥⬜⬜ 97
Overall Score 412

🟥🟧🟨🟩🟦

🟧🟧🟧🟧🟧🟧🟧🟧🟧🟧🟧🟧
`;
