const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const srcStatic = path.join(root, "src", "renderer");
const destStatic = path.join(root, "dist", "renderer");

fs.mkdirSync(destStatic, { recursive: true });

for (const file of ["index.html", "styles.css"]) {
  fs.copyFileSync(path.join(srcStatic, file), path.join(destStatic, file));
}

const iconsSrc = path.join(srcStatic, "icons");
const iconsDest = path.join(destStatic, "icons");
if (fs.existsSync(iconsSrc)) {
  fs.mkdirSync(iconsDest, { recursive: true });
  for (const name of fs.readdirSync(iconsSrc)) {
    fs.copyFileSync(path.join(iconsSrc, name), path.join(iconsDest, name));
  }
}

const configSrc = path.join(root, "config");
const configDest = path.join(root, "dist", "config");
fs.mkdirSync(configDest, { recursive: true });
fs.copyFileSync(
  path.join(configSrc, "games.json"),
  path.join(configDest, "games.json")
);

console.log("Copied static assets and config.");
