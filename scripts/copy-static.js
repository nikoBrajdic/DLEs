const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const srcStatic = path.join(root, "src", "renderer");
const destStatic = path.join(root, "dist", "renderer");

fs.mkdirSync(destStatic, { recursive: true });

for (const file of [
  "index.html",
  "styles.css",
  "splash.html",
  "splash.css",
  "splash.js",
]) {
  const src = path.join(srcStatic, file);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, path.join(destStatic, file));
  }
}

function copyDir(src, dest) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const name of fs.readdirSync(src)) {
    const from = path.join(src, name);
    const to = path.join(dest, name);
    if (fs.statSync(from).isDirectory()) copyDir(from, to);
    else fs.copyFileSync(from, to);
  }
}

copyDir(path.join(srcStatic, "icons"), path.join(destStatic, "icons"));
copyDir(path.join(srcStatic, "fonts"), path.join(destStatic, "fonts"));

const configSrc = path.join(root, "config");
const configDest = path.join(root, "dist", "config");
fs.mkdirSync(configDest, { recursive: true });
fs.copyFileSync(
  path.join(configSrc, "games.json"),
  path.join(configDest, "games.json")
);

console.log("Copied static assets and config.");
