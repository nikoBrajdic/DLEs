import fs from "fs";
import path from "path";
import { app } from "electron";
import type { DayState, GameConfig, GameDayScore } from "../shared/types";
import { sanitizeShare } from "./share-format";

function todayKey(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function statePath(date = todayKey()): string {
  return path.join(app.getPath("userData"), "scores", `${date}.json`);
}

function emptyScore(gameId: string): GameDayScore {
  return {
    gameId,
    shareText: null,
    comment: "",
    done: false,
    capturedAt: null,
  };
}

export function loadDayState(games: GameConfig[]): DayState {
  const date = todayKey();
  const file = statePath(date);
  let existing: DayState | null = null;
  try {
    if (fs.existsSync(file)) {
      existing = JSON.parse(fs.readFileSync(file, "utf8")) as DayState;
    }
  } catch {
    existing = null;
  }

  const scores: Record<string, GameDayScore> = {};
  let dirty = false;
  for (const g of games) {
    const row = existing?.scores?.[g.id] ?? emptyScore(g.id);
    if (row.shareText) {
      const cleaned = sanitizeShare(g.id, row.shareText);
      if (cleaned !== row.shareText) {
        row.shareText = cleaned;
        dirty = true;
      }
    }
    scores[g.id] = row;
  }

  const state: DayState = {
    date,
    scores,
    wrapUpOpened: existing?.wrapUpOpened ?? false,
  };
  if (dirty) saveDayState(state);
  return state;
}

export function saveDayState(state: DayState): void {
  const file = statePath(state.date);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(state, null, 2), "utf8");
}

export function updateGameScore(
  state: DayState,
  gameId: string,
  patch: Partial<GameDayScore>
): DayState {
  const prev = state.scores[gameId] ?? emptyScore(gameId);
  state.scores[gameId] = { ...prev, ...patch, gameId };
  saveDayState(state);
  return state;
}
