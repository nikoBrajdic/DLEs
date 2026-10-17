export interface GameConfig {
  id: string;
  name: string;
  url: string;
  /** Tab favicon (absolute URL or path relative to the shell renderer). */
  favicon?: string;
  /** When false, wait until the tab is selected before loading (MapTap). Default true. */
  preload?: boolean;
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
