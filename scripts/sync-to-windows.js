#!/usr/bin/env node
/**
 * Mirror the WSL repo to a native Windows path for GPU-backed Electron / .exe builds.
 * Default: C:\Users\<user>\repos\dle
 */
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const winUser =
  process.env.WIN_USER ||
  (fs.existsSync("/mnt/c/Users/brajd") ? "brajd" : null);
if (!winUser) {
  console.error("Set WIN_USER to your Windows username (folder under C:\\Users).");
  process.exit(1);
}

const dest = process.env.WIN_DLE_DIR || `/mnt/c/Users/${winUser}/repos/dle`;
fs.mkdirSync(path.dirname(dest), { recursive: true });

const rsync = spawnSync(
  "rsync",
  [
    "-a",
    "--delete",
    "--exclude",
    "node_modules",
    "--exclude",
    "dist",
    "--exclude",
    "release",
    "--exclude",
    ".git",
    `${root}/`,
    `${dest}/`,
  ],
  { stdio: "inherit" }
);

if (rsync.status !== 0) process.exit(rsync.status ?? 1);
console.log(`Synced → ${dest}`);
console.log(`Windows path: C:\\Users\\${winUser}\\repos\\dle`);
