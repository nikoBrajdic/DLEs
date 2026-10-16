export interface GameConfig {
  id: string;
  name: string;
  url: string;
  shareButtonSelector: string;
  doneSelectors: string[];
  clipboardPatterns: string[];
  notes?: string;
}

export interface GamesFile {
  games: GameConfig[];
}

export interface GameDayScore {
  gameId: string;
  shareText: string | null;
  comment: string;
  done: boolean;
  capturedAt: string | null;
}

export interface DayState {
  date: string;
  scores: Record<string, GameDayScore>;
  wrapUpOpened: boolean;
}

export type WindowMode = "maximized" | "windowed" | "fullscreen";
