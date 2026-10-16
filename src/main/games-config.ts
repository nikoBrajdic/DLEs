import fs from "fs";
import path from "path";
import type { GameConfig, GamesFile } from "../shared/types";

export function loadGamesConfig(): GameConfig[] {
  const candidates = [
    path.join(__dirname, "..", "config", "games.json"),
    path.join(__dirname, "..", "..", "config", "games.json"),
    path.join(process.cwd(), "config", "games.json"),
  ];

  for (const file of candidates) {
    if (fs.existsSync(file)) {
      const data = JSON.parse(fs.readFileSync(file, "utf8")) as GamesFile;
      return data.games;
    }
  }

  throw new Error("Could not find config/games.json");
}
