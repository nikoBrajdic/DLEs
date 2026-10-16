#!/usr/bin/env node
/**
 * Run with system Node (not Electron) so sqlite3/DPAPI prebuilds work.
 * Writes JSON cookie lists for DLE game origins.
 *
 * Usage:
 *   node dump-cookies.js [outputPath]
 */
const fs = require("fs");
const path = require("path");
const chrome = require("chrome-cookies-secure");

const URLS = [
  "https://www.centumth.com/",
  "https://www.majoritygame.com/",
  "https://maptap.gg/",
  "https://magnitudle.com/",
  "https://topfivetrivia.com/",
  "https://www.trivmount.com/",
];

function getCookies(url) {
  return new Promise((resolve, reject) => {
    if (typeof chrome.getCookiesPuppeteer === "function") {
      chrome.getCookiesPuppeteer(url, (err, cookies) => {
        if (err) reject(err);
        else resolve(cookies || []);
      });
    } else {
      chrome.getCookies(url, (err, map) => {
        if (err) reject(err);
        else {
          const host = new URL(url).hostname;
          resolve(
            Object.entries(map || {}).map(([name, value]) => ({
              name,
              value,
              domain: host,
              path: "/",
              secure: true,
            }))
          );
        }
      });
    }
  });
}

async function main() {
  const outPath =
    process.argv[2] ||
    path.join(
      process.env.APPDATA || process.env.HOME || ".",
      "dle-score-app",
      "chrome-cookies.json"
    );
  fs.mkdirSync(path.dirname(outPath), { recursive: true });

  const byUrl = {};
  const errors = [];
  for (const url of URLS) {
    try {
      byUrl[url] = await getCookies(url);
      console.error(`ok ${url} (${byUrl[url].length} cookies)`);
    } catch (err) {
      byUrl[url] = [];
      errors.push(`${url}: ${err.message || err}`);
      console.error(`fail ${url}: ${err.message || err}`);
    }
  }

  const payload = {
    exportedAt: new Date().toISOString(),
    byUrl,
    errors,
  };
  fs.writeFileSync(outPath, JSON.stringify(payload, null, 2), "utf8");
  console.log(outPath);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
