const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

// share-format.ts is TypeScript; these tests read its compiled output (run `tsc` first).
const compiled = path.join(__dirname, "..", "..", "dist", "main", "share-format.js");
const skip = fs.existsSync(compiled) ? false : "dist/main/share-format.js not built";
const load = () => require(compiled);

const ODDLING_RAW =
  "oddling. ✦ 2026-11-30\n242/700 points · 6/7 missions landed\n🟩⬜⬛⬜🟪🟨⬜\nHow far can your estimates fly?\nhttps://oddling.io/";
const FARFLUNG_RAW =
  "Farflung #57 · 195/500 km\nUncommon · Rare · Miss · Rare · Miss\nhttps://farflung.game/s/6hxv7t?e=57";

test("oddling: keeps tiles and total, drops title, tagline and URL; idempotent", { skip }, () => {
  const { sanitizeShare } = load();
  const out = sanitizeShare("oddling", ODDLING_RAW);
  assert.equal(out, "🚀 🟩⬜⬛⬜🟪🟨⬜ - 242/700");
  assert.equal(sanitizeShare("oddling", out), out);
  assert.equal(sanitizeShare("oddling", ODDLING_RAW.replace("2026-11-30", "2026-11-30 · bonus 2")), out);
});

test("farflung: keeps km and tiers, drops #N and link; idempotent; assist stars kept", { skip }, () => {
  const { sanitizeShare } = load();
  const out = sanitizeShare("farflung", FARFLUNG_RAW);
  assert.equal(out, "🧭 195/500 km - Uncommon · Rare · Miss · Rare · Miss");
  assert.equal(sanitizeShare("farflung", out), out);
  const starred = sanitizeShare("farflung", "Farflung #58 · 1,204/1,000 km**\nWell known · Elusive · Farflung · Common · Miss\nhttps://farflung.game/s/x?e=58");
  assert.equal(starred, "🧭 1204/1000 km** - Well known · Elusive · Farflung · Common · Miss");
  assert.equal(sanitizeShare("farflung", "Farflung ∞ · 90/500 km\nMiss · Miss · Miss · Miss · Rare"), "🧭 90/500 km - Miss · Miss · Miss · Miss · Rare");
});

test("single shares are not mistaken for a wrap-up paste", { skip }, () => {
  const { looksLikeWhatsAppWrapup, sanitizeShare } = load();
  assert.equal(looksLikeWhatsAppWrapup(ODDLING_RAW), false);
  assert.equal(looksLikeWhatsAppWrapup(FARFLUNG_RAW), false);
  const wrap = [sanitizeShare("oddling", ODDLING_RAW), sanitizeShare("farflung", FARFLUNG_RAW)].join("\n\n");
  assert.equal(looksLikeWhatsAppWrapup(wrap), true);
});
