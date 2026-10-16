import { clipboard } from "electron";
import type { GameConfig } from "../shared/types";

export function readClipboardText(): string {
  try {
    return clipboard.readText() || "";
  } catch {
    return "";
  }
}

export function matchesGameClipboard(text: string, game: GameConfig): boolean {
  if (!text.trim()) return false;
  return game.clipboardPatterns.some((pat) => {
    try {
      return new RegExp(pat, "m").test(text);
    } catch {
      return text.includes(pat);
    }
  });
}

export function matchAnyGame(
  text: string,
  games: GameConfig[],
  preferredId?: string
): GameConfig | null {
  if (!text.trim()) return null;
  if (preferredId) {
    const preferred = games.find((g) => g.id === preferredId);
    if (preferred && matchesGameClipboard(text, preferred)) return preferred;
  }
  return games.find((g) => matchesGameClipboard(text, g)) ?? null;
}
