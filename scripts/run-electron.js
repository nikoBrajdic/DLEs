#!/usr/bin/env node
const { spawn } = require("child_process");
const path = require("path");
const fs = require("fs");

const root = path.join(__dirname, "..");
const libRoot = path.join(
  process.env.HOME || "",
  ".local",
  "electron-libs",
  "root"
);
const libDirs = [
  path.join(libRoot, "usr", "lib", "x86_64-linux-gnu"),
  path.join(libRoot, "lib", "x86_64-linux-gnu"),
].filter((d) => fs.existsSync(d));

const env = { ...process.env };
if (libDirs.length) {
  env.LD_LIBRARY_PATH = [...libDirs, env.LD_LIBRARY_PATH || ""]
    .filter(Boolean)
    .join(":");
}

// WSL / headless-ish GPU stacks often need software fallbacks
const electronArgs = [
  ".",
  "--enable-features=UseOzonePlatform",
  "--ozone-platform=x11",
];

const child = spawn(
  path.join(root, "node_modules", ".bin", "electron"),
  electronArgs,
  {
    cwd: root,
    env,
    stdio: "inherit",
  }
);

child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  process.exit(code ?? 1);
});
