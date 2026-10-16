/**
 * Normalize game share strings for WhatsApp: drop puzzle #, daily subject, and URLs.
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

/** Centumth: drop date/topic + URL; keep Centumth, emoji ranks, Total. */
function sanitizeCentumth(text: string): string {
  const lines = stripUrls(text)
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  const out: string[] = ["Centumth"];
  for (const line of lines) {
    if (/^Centumth\b/i.test(line)) continue;
    const total = line.match(/Total:\s*\d+\/490/i);
    if (total) {
      out.push(total[0]);
      continue;
    }
    if (line.includes("|") || /[🎯🔵🟢🟡🟠💡❌⬜]/.test(line)) {
      out.push(line);
    }
  }
  return out.join("\n");
}

/** Majority: drop #N and URL. */
function sanitizeMajority(text: string): string {
  const lines = stripUrls(text)
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => l.replace(/^Majority\s*#\d+\s*/i, "Majority").trim());

  const out: string[] = [];
  let sawHeader = false;
  for (const line of lines) {
    if (/^Majority$/i.test(line)) {
      if (!sawHeader) {
        out.push("Majority");
        sawHeader = true;
      }
      continue;
    }
    if (!sawHeader) {
      out.push("Majority");
      sawHeader = true;
    }
    out.push(line);
  }
  if (!sawHeader) out.unshift("Majority");
  return out.join("\n");
}

/** MapTap: drop host/date; keep emoji scores + final score. */
function sanitizeMaptap(text: string): string {
  let s = stripUrls(text);
  s = s
    .replace(/\bwww\.maptap\.gg\b/gi, "")
    .replace(/\bmaptap\.gg\b/gi, "")
    .replace(
      /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+\d{1,2}\b/gi,
      ""
    )
    .replace(/\s{2,}/g, " ")
    .trim();
  const final = s.match(/Final score:\s*\d+/i)?.[0] ?? "";
  const emos = s.replace(/Final score:\s*\d+/i, "").trim();
  const parts = ["MapTap"];
  if (emos) parts.push(emos);
  if (final) parts.push(final);
  return parts.join("\n");
}

/** Magnitudle: drop URL only. */
function sanitizeMagnitudle(text: string): string {
  return stripUrls(text)
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .join("\n");
}

/** Top 5: drop category, (#N), URL. */
function sanitizeTopfive(text: string): string {
  const lines = stripUrls(text)
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => l.replace(/^Top 5\s+.+?\s*\(#\d+\)\s*/i, "Top 5").trim());

  const out: string[] = [];
  let sawHeader = false;
  for (const line of lines) {
    if (/^Top 5$/i.test(line)) {
      if (!sawHeader) {
        out.push("Top 5");
        sawHeader = true;
      }
      continue;
    }
    if (!sawHeader) {
      out.push("Top 5");
      sawHeader = true;
    }
    out.push(line);
  }
  if (!sawHeader) out.unshift("Top 5");
  return out.join("\n");
}

/** Trivmount: drop #N and URL. */
function sanitizeTrivmount(text: string): string {
  return stripUrls(text)
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => l.replace(/^Trivmount\s*#\d+\s*/i, "Trivmount ").replace(/\s+/g, " ").trim())
    .join("\n");
}

/**
 * Complete example WhatsApp paste after sanitization
 * (illustrative scores — structure is what the app produces).
 */
export const EXAMPLE_WHATSAPP_WRAPUP = `DLE 2026-10-16

Centumth
🎯 96 | 🔵 85 | 🟢 58 | 🟡 22 | ❌
Total: 261/490

Majority
⭐⭐☆⭐☆
3/5 majorities · 61% crowd sync

MapTap
100🎯 90🎉 97🔥 85🌟 63🤨
Final score: 828

Size It Up
Overall Score 412

🟥🟥🟥🟥⬜ 80
🟥🟥🟥⬜⬜ 62
🟥🟥🟥🟥🟥 95
🟥🟥🟥🟥⬜ 78
🟥🟥🟥⬜⬜ 97

Top 5
🟥🟧🟨🟩🟦

Trivmount ⛰️ SUMMIT
🟧🟧🟧🟧🟧🟧🟧🟧🟧🟧🟧🟧
`;
