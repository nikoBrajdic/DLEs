import {
  app,
  BrowserWindow,
  BrowserView,
  ipcMain,
  clipboard,
  session,
  dialog,
} from "electron";
import fs from "fs";
import path from "path";
import { loadGamesConfig } from "./games-config";
import {
  loadDayState,
  saveDayState,
  updateGameScore,
} from "./persistence";
import {
  matchAnyGame,
  matchesGameClipboard,
  readClipboardText,
} from "./clipboard-watch";
import { sanitizeShare } from "./share-format";
import {
  exampleManualCookieJson,
  importIdentityForGame,
  ingestManualCookieText,
  ingestManualLocalStorageText,
  injectLocalStorage,
  loadBestCookieDump,
  loadLocalStorageDump,
  readChromeLocalStorage,
  runChromeCookieDump,
} from "./chrome-identity";
import { tryDismissConsent } from "./consent-dismiss";
import type { DayState, GameConfig, WindowMode } from "../shared/types";

function bootLog(msg: string): void {
  try {
    const dir = app.getPath("userData");
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(
      path.join(dir, "boot.log"),
      `[${new Date().toISOString()}] ${msg}\n`,
      "utf8"
    );
  } catch {
    // ignore
  }
}

const TAB_BAR_HEIGHT = 48;
const CLIPBOARD_POLL_MS = 700;
const DONE_POLL_MS = 1800;
const AUTO_SHARE_COOLDOWN_MS = 8000;

/** Overlay scrollbars for game pages (transparent gutter, thumb on scroll/hover). */
const GAME_SCROLLBAR_CSS = `
::-webkit-scrollbar { width: 10px; height: 10px; background: transparent; }
::-webkit-scrollbar-track { background: transparent; }
::-webkit-scrollbar-corner { background: transparent; }
::-webkit-scrollbar-thumb {
  background: transparent;
  border-radius: 999px;
  border: 2px solid transparent;
  background-clip: padding-box;
}
::-webkit-scrollbar-thumb:hover,
::-webkit-scrollbar-thumb:active,
html.is-scrolling::-webkit-scrollbar-thumb,
html.is-scrolling *::-webkit-scrollbar-thumb {
  background: rgba(255, 255, 255, 0.2);
  background-clip: padding-box;
}
`;

const GAME_SCROLLBAR_JS = `
(() => {
  if (window.__dleScrollHook) return;
  window.__dleScrollHook = true;
  let t = 0;
  const onScroll = () => {
    document.documentElement.classList.add("is-scrolling");
    clearTimeout(t);
    t = setTimeout(() => document.documentElement.classList.remove("is-scrolling"), 900);
  };
  window.addEventListener("scroll", onScroll, { capture: true, passive: true });
  document.addEventListener("scroll", onScroll, { capture: true, passive: true });
})();
`;

/** Match Chrome/Firefox “100%” — respect OS DPI, do not override device scale. */
function applyBrowserZoom(wc: Electron.WebContents): void {
  try {
    wc.setZoomFactor(1);
    wc.setVisualZoomLevelLimits(1, 1);
  } catch {
    // older Chromium builds may not support visual zoom limits
  }
}

let mainWindow: BrowserWindow | null = null;
/**
 * Translucent shell painted above game views.
 * Normally only the top chrome strip (so clicks reach the game);
 * expands to full window while wrap-up / settings dialogs are open.
 */
let shellView: BrowserView | null = null;
let shellExpanded = false;
let games: GameConfig[] = [];
let dayState: DayState;
let activeGameId: string | null = null;
let windowMode: WindowMode = "maximized";
const views = new Map<string, BrowserView>();
let lastClipboard = "";
let clipboardTimer: NodeJS.Timeout | null = null;
let doneTimers = new Map<string, NodeJS.Timeout>();
/** Prevents hammering Share after a finish is detected. */
const autoShareAt = new Map<string, number>();
const identityImported = new Set<string>();
const localStorageInjected = new Set<string>();
/** Per-game consent auto-dismiss timers (CMP banners). */
const consentTimers = new Map<string, NodeJS.Timeout>();
const consentDismissed = new Set<string>();

function shellWc(): Electron.WebContents | null {
  if (shellView && !shellView.webContents.isDestroyed()) {
    return shellView.webContents;
  }
  return mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents : null;
}

function raiseShell(): void {
  if (!mainWindow || !shellView) return;
  try {
    mainWindow.setTopBrowserView(shellView);
  } catch {
    // view may not be attached yet
  }
}

function injectGameScrollbars(wc: Electron.WebContents): void {
  void wc.insertCSS(GAME_SCROLLBAR_CSS).catch(() => undefined);
  void wc.executeJavaScript(GAME_SCROLLBAR_JS, true).catch(() => undefined);
}

function rendererHtml(): string {
  return path.join(__dirname, "..", "renderer", "index.html");
}

function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (!mainWindow.isVisible()) {
    mainWindow.show();
  }
  mainWindow.maximize();
  mainWindow.focus();
  mainWindow.moveTop();
  windowMode = "maximized";
  layoutViews();
  // BrowserView sometimes needs a second layout tick on Windows after show/maximize
  setTimeout(() => layoutViews(), 50);
  setTimeout(() => layoutViews(), 250);
  bootLog("window shown");
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    show: true,
    frame: false,
    autoHideMenuBar: true,
    // Opaque fallback behind games; shell view is translucent on top.
    backgroundColor: "#1a1d23",
    skipTaskbar: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      zoomFactor: 1,
      backgroundThrottling: true,
    },
  });

  // Host window is empty — UI lives in the overlay shell BrowserView.
  void mainWindow.loadURL(
    "data:text/html,<html><body style='margin:0;background:#1a1d23'></body></html>"
  );

  shellView = new BrowserView({
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      zoomFactor: 1,
      backgroundThrottling: false,
    },
  });
  mainWindow.addBrowserView(shellView);
  bootLog(`loading shell ${rendererHtml()}`);
  void shellView.webContents.loadFile(rendererHtml());
  applyBrowserZoom(shellView.webContents);

  // ready-to-show is preferred; also force-show on did-finish-load so we never
  // stay invisible (paintWhenInitiallyHidden:false previously blocked show).
  let shown = false;
  const reveal = () => {
    if (shown) return;
    shown = true;
    showMainWindow();
  };
  mainWindow.once("ready-to-show", reveal);
  shellView.webContents.once("did-finish-load", reveal);
  setTimeout(reveal, 1500);

  mainWindow.on("resize", () => layoutViews());
  mainWindow.on("maximize", () => {
    windowMode = "maximized";
    notifyShell();
    layoutViews();
  });
  mainWindow.on("unmaximize", () => {
    if (windowMode !== "fullscreen") {
      windowMode = "windowed";
      notifyShell();
    }
    layoutViews();
  });
  mainWindow.on("enter-full-screen", () => {
    windowMode = "fullscreen";
    notifyShell();
    layoutViews();
  });
  mainWindow.on("leave-full-screen", () => {
    windowMode = mainWindow?.isMaximized() ? "maximized" : "windowed";
    notifyShell();
    layoutViews();
  });
  mainWindow.on("closed", () => {
    stopWatchers();
    views.clear();
    shellView = null;
    mainWindow = null;
  });
}

function layoutViews(): void {
  if (!mainWindow) return;
  const [width, height] = mainWindow.getContentSize();
  // Games fill the window; translucent chrome overlaps the top edge.
  const gameBounds = { x: 0, y: 0, width, height };
  for (const [id, view] of views) {
    if (id === activeGameId) {
      view.setBounds(gameBounds);
      view.setAutoResize({ width: true, height: true });
    } else {
      view.setBounds({ x: 0, y: 0, width: 0, height: 0 });
    }
  }
  if (shellView) {
    // Full window only for modals — otherwise chrome strip so games stay clickable.
    const shellH = shellExpanded ? height : TAB_BAR_HEIGHT;
    shellView.setBounds({ x: 0, y: 0, width, height: shellH });
    shellView.setAutoResize({ width: true, height: false });
    raiseShell();
  }
}

function expandShell(expanded: boolean): void {
  shellExpanded = expanded;
  layoutViews();
}

function allowClipboard(ses: Electron.Session): void {
  ses.setPermissionRequestHandler((_wc, permission, cb) => {
    if (
      permission === "clipboard-sanitized-write" ||
      permission === "clipboard-read"
    ) {
      cb(true);
      return;
    }
    cb(false);
  });
}

function shouldPreload(game: GameConfig): boolean {
  return game.preload !== false;
}

async function prepareIdentity(
  game: GameConfig,
  partition: string,
  force = false
): Promise<void> {
  if (!force && identityImported.has(game.id)) return;
  identityImported.add(game.id);
  try {
    await importIdentityForGame(partition, game.url, bootLog);
  } catch (err) {
    bootLog(`identity import failed ${game.id}: ${err}`);
  }
}

async function reimportAllIdentity(): Promise<{ total: number }> {
  identityImported.clear();
  localStorageInjected.clear();
  let total = 0;
  for (const g of games) {
    const partition = `persist:game-${g.id}`;
    const result = await importIdentityForGame(partition, g.url, bootLog);
    total += result.cookiesSet;
    identityImported.add(g.id);
    const view = views.get(g.id);
    if (view && !view.webContents.isDestroyed()) {
      view.webContents.reload();
    }
  }
  return { total };
}

function hideGameViews(): void {
  for (const view of views.values()) {
    view.setBounds({ x: 0, y: 0, width: 0, height: 0 });
  }
}

function collectFrames(wc: Electron.WebContents): Electron.WebFrameMain[] {
  try {
    const main = wc.mainFrame;
    return [main, ...main.framesInSubtree];
  } catch {
    return [];
  }
}

async function dismissConsentOnce(gameId: string, wc: Electron.WebContents): Promise<boolean> {
  if (consentDismissed.has(gameId) || wc.isDestroyed()) return false;
  const hit = await tryDismissConsent(collectFrames(wc));
  if (hit) {
    consentDismissed.add(gameId);
    bootLog(`consent dismissed ${gameId}: ${hit}`);
    const t = consentTimers.get(gameId);
    if (t) clearInterval(t);
    consentTimers.delete(gameId);
    return true;
  }
  return false;
}

function startConsentPolling(game: GameConfig, wc: Electron.WebContents): void {
  if (consentTimers.has(game.id)) return;
  let attempts = 0;
  const timer = setInterval(() => {
    attempts += 1;
    if (attempts > 40 || consentDismissed.has(game.id) || wc.isDestroyed()) {
      clearInterval(timer);
      consentTimers.delete(game.id);
      return;
    }
    void dismissConsentOnce(game.id, wc);
  }, 750);
  consentTimers.set(game.id, timer);
}

function ensureView(game: GameConfig): BrowserView {
  const existing = views.get(game.id);
  if (existing) return existing;

  const partition = `persist:game-${game.id}`;
  allowClipboard(session.fromPartition(partition));

  const view = new BrowserView({
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      partition,
      zoomFactor: 1,
      // Keep preloaded background tabs warm so finish detection still runs
      backgroundThrottling: !shouldPreload(game),
    },
  });

  views.set(game.id, view);
  mainWindow?.addBrowserView(view);
  applyBrowserZoom(view.webContents);
  view.webContents.on("did-finish-load", () => {
    applyBrowserZoom(view.webContents);
    injectGameScrollbars(view.webContents);
    startConsentPolling(game, view.webContents);
    void dismissConsentOnce(game.id, view.webContents);
    if (localStorageInjected.has(game.id)) return;
    void (async () => {
      try {
        const origin = new URL(game.url).origin;
        const ls = await readChromeLocalStorage(origin);
        if (!Object.keys(ls).length) return;
        localStorageInjected.add(game.id);
        const n = await injectLocalStorage(
          (code, ug) => view.webContents.executeJavaScript(code, ug),
          ls
        );
        bootLog(`localStorage injected ${game.id}: ${n} keys`);
        if (n > 0) {
          // Allow CMP dismiss again after identity reload
          consentDismissed.delete(game.id);
          view.webContents.reload();
        }
      } catch (err) {
        bootLog(`localStorage inject ${game.id}: ${err}`);
      }
    })();
  });
  view.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  view.webContents.setUserAgent(
    // Stay close to stock Chrome desktop UA so sites serve the same layout
    view.webContents.getUserAgent().replace(/Electron\/[\d.]+ /, "")
  );
  // Apply cookies before first navigation so CMP can see consent on load.
  void (async () => {
    await prepareIdentity(game, partition);
    if (!view.webContents.isDestroyed()) {
      await view.webContents.loadURL(game.url);
    }
  })();
  startDonePolling(game);
  return view;
}

function setActiveGame(gameId: string): void {
  const game = games.find((g) => g.id === gameId);
  if (!game || !mainWindow) return;
  activeGameId = gameId;
  ensureView(game);
  layoutViews();
  raiseShell();
  notifyShell();
}

function notifyShell(): void {
  shellWc()?.send("shell:state", {
    games,
    dayState,
    activeGameId,
    windowMode,
    allDone: games.every((g) => dayState.scores[g.id]?.shareText),
  });
}

function captureShare(gameId: string, text: string, markDone = true): void {
  const trimmed = text.trim();
  if (!trimmed) return;
  const cleaned = sanitizeShare(gameId, trimmed);
  dayState = updateGameScore(dayState, gameId, {
    shareText: cleaned,
    done: markDone,
    capturedAt: new Date().toISOString(),
  });
  // Keep system clipboard aligned with the sanitized form for quick paste
  try {
    clipboard.writeText(cleaned);
    lastClipboard = cleaned;
  } catch {
    lastClipboard = cleaned;
  }
  notifyShell();
  bootLog(`captured ${gameId}: ${cleaned.split("\n")[0]}…`);

  if (games.every((g) => dayState.scores[g.id]?.shareText)) {
    shellWc()?.send("shell:all-done");
  }
}

function startClipboardWatch(): void {
  lastClipboard = readClipboardText();
  if (clipboardTimer) clearInterval(clipboardTimer);
  clipboardTimer = setInterval(() => {
    const text = readClipboardText();
    if (!text || text === lastClipboard) return;
    lastClipboard = text;
    const matched = matchAnyGame(text, games, activeGameId ?? undefined);
    if (matched) {
      captureShare(matched.id, text);
    }
  }, CLIPBOARD_POLL_MS);
}

async function clickShareButton(game: GameConfig): Promise<boolean> {
  const view = views.get(game.id);
  if (!view || view.webContents.isDestroyed()) return false;
  const selector = JSON.stringify(game.shareButtonSelector);
  try {
    return Boolean(
      await view.webContents.executeJavaScript(
        `(() => {
          const isShareLabel = (x) => {
            const t = (x.textContent || "").replace(/\\s+/g, " ").trim();
            return /^(share|share result|copied!?)$/i.test(t)
              || /^share\\b/i.test(t);
          };
          // Prefer labeled Share buttons so broad CSS selectors cannot
          // click help / how-to-play controls (Magnitudle tutorial bug).
          const byText = Array.from(document.querySelectorAll("button")).find(isShareLabel);
          if (byText) { byText.click(); return true; }
          const el = document.querySelector(${selector});
          if (el && isShareLabel(el)) { el.click(); return true; }
          if (el && (/share/i.test(el.id || "") || /share/i.test(el.className || ""))) {
            el.click(); return true;
          }
          // Last resort: only click selector if it looks share-related
          if (el && (el.getAttribute("aria-label") || "").toLowerCase().includes("share")) {
            el.click(); return true;
          }
          return false;
        })()`,
        true
      )
    );
  } catch {
    return false;
  }
}

async function autoShareIfNeeded(game: GameConfig): Promise<void> {
  if (dayState.scores[game.id]?.shareText) return;
  const last = autoShareAt.get(game.id) ?? 0;
  if (Date.now() - last < AUTO_SHARE_COOLDOWN_MS) return;
  autoShareAt.set(game.id, Date.now());
  bootLog(`auto-share attempt ${game.id}`);
  const clicked = await clickShareButton(game);
  if (!clicked) {
    bootLog(`auto-share: button not found ${game.id}`);
    return;
  }
  // Wait briefly for the game to write the clipboard, then capture
  for (let i = 0; i < 8; i++) {
    await new Promise((r) => setTimeout(r, 350));
    const text = readClipboardText();
    if (text && text !== lastClipboard && matchesGameClipboard(text, game)) {
      captureShare(game.id, text);
      return;
    }
  }
  bootLog(`auto-share: clipboard not updated yet for ${game.id}`);
}

const DONE_PROBE = `
(() => {
  const selectors = __SELECTORS__;
  for (const sel of selectors) {
    try {
      const el = document.querySelector(sel);
      if (el && el.offsetParent !== null) return true;
      if (el) return true;
    } catch (e) {}
  }
  // Heuristic: visible Share / Share result buttons (label text only)
  const buttons = Array.from(document.querySelectorAll("button"));
  return buttons.some((b) => {
    const t = (b.textContent || "").replace(/\\s+/g, " ").trim();
    return /^(share|share result|copied!?)$/i.test(t);
  });
})()
`;

function startDonePolling(game: GameConfig): void {
  if (doneTimers.has(game.id)) return;
  const timer = setInterval(async () => {
    // MapTap (no preload): only watch while its tab is active (duration achievements).
    // Preloaded games: watch in background so finish → auto-share without switching tabs.
    if (!shouldPreload(game) && game.id !== activeGameId) return;
    const view = views.get(game.id);
    if (!view || view.webContents.isDestroyed()) return;
    if (dayState.scores[game.id]?.shareText) return;
    try {
      // Use doneSelectors only — shareButtonSelector can be too broad
      // (e.g. Magnitudle "main button" matched the how-to-play control).
      const selectors = JSON.stringify([...game.doneSelectors]);
      const code = DONE_PROBE.replace("__SELECTORS__", selectors);
      const visible = await view.webContents.executeJavaScript(code, true);
      if (visible) {
        const already = dayState.scores[game.id]?.done;
        dayState = updateGameScore(dayState, game.id, { done: true });
        if (!already) notifyShell();
        void autoShareIfNeeded(game);
      }
    } catch {
      // page may still be loading
    }
  }, DONE_POLL_MS);
  doneTimers.set(game.id, timer);
}

function stopWatchers(): void {
  if (clipboardTimer) clearInterval(clipboardTimer);
  clipboardTimer = null;
  for (const t of doneTimers.values()) clearInterval(t);
  doneTimers.clear();
  for (const t of consentTimers.values()) clearInterval(t);
  consentTimers.clear();
}

function registerIpc(): void {
  ipcMain.handle("shell:get-state", () => ({
    games,
    dayState,
    activeGameId,
    windowMode,
    allDone: games.every((g) => dayState.scores[g.id]?.shareText),
  }));

  ipcMain.handle("shell:select-tab", (_e, gameId: string) => {
    setActiveGame(gameId);
    return true;
  });

  ipcMain.handle("shell:window-minimize", () => {
    mainWindow?.minimize();
  });

  ipcMain.handle("shell:window-toggle-mode", () => {
    if (!mainWindow) return windowMode;
    if (windowMode === "fullscreen") {
      mainWindow.setFullScreen(false);
      mainWindow.maximize();
      windowMode = "maximized";
    } else if (windowMode === "maximized") {
      mainWindow.unmaximize();
      windowMode = "windowed";
    } else {
      mainWindow.maximize();
      windowMode = "maximized";
    }
    notifyShell();
    return windowMode;
  });

  ipcMain.handle("shell:window-close", () => {
    mainWindow?.close();
  });

  ipcMain.handle("shell:capture-clipboard", (_e, gameId?: string) => {
    const text = readClipboardText();
    const id = gameId || activeGameId;
    if (!id) return { ok: false, reason: "no-active-game" };
    const game = games.find((g) => g.id === id);
    if (!game) return { ok: false, reason: "unknown-game" };
    if (!text.trim()) return { ok: false, reason: "empty-clipboard" };
    // Prefer pattern match, but allow manual capture of any text for the active game
    if (
      matchesGameClipboard(text, game) ||
      !games.some((g) => matchesGameClipboard(text, g))
    ) {
      captureShare(id, text);
      lastClipboard = text;
      return { ok: true, text };
    }
    const other = matchAnyGame(text, games);
    if (other) {
      captureShare(other.id, text);
      lastClipboard = text;
      return { ok: true, text, assignedTo: other.id };
    }
    captureShare(id, text);
    lastClipboard = text;
    return { ok: true, text };
  });

  ipcMain.handle(
    "shell:set-comment",
    (_e, gameId: string, comment: string) => {
      dayState = updateGameScore(dayState, gameId, { comment });
      notifyShell();
      return dayState;
    }
  );

  ipcMain.handle(
    "shell:set-share-text",
    (_e, gameId: string, shareText: string) => {
      captureShare(gameId, shareText);
      return dayState;
    }
  );

  ipcMain.handle("shell:copy-wrapup", (_e, payload: string) => {
    clipboard.writeText(payload);
    lastClipboard = payload;
    dayState.wrapUpOpened = true;
    saveDayState(dayState);
    return true;
  });

  ipcMain.handle("shell:open-wrapup", () => {
    dayState.wrapUpOpened = true;
    saveDayState(dayState);
    expandShell(true);
    hideGameViews();
    notifyShell();
    return dayState;
  });

  ipcMain.handle("shell:close-wrapup", () => {
    expandShell(false);
    layoutViews();
    notifyShell();
    return true;
  });

  ipcMain.handle("shell:reload-active", () => {
    if (!activeGameId) return false;
    views.get(activeGameId)?.webContents.reload();
    return true;
  });

  ipcMain.handle("shell:click-share", async (_e, gameId?: string) => {
    const id = gameId || activeGameId;
    if (!id) return { ok: false };
    const game = games.find((g) => g.id === id);
    if (!game) return { ok: false };
    autoShareAt.delete(id);
    await autoShareIfNeeded(game);
    return { ok: Boolean(dayState.scores[id]?.shareText) };
  });

  ipcMain.handle("shell:reimport-identity", async () => {
    return reimportAllIdentity();
  });

  ipcMain.handle("shell:cookies-example", () => exampleManualCookieJson());

  ipcMain.handle("shell:cookies-status", () => {
    const dump = loadBestCookieDump();
    const origins = Object.keys(dump?.byUrl || {});
    const cookieCount = origins.reduce(
      (n, o) => n + (dump?.byUrl?.[o]?.length || 0),
      0
    );
    return {
      hasDump: Boolean(dump),
      source: dump?.source || null,
      cookieCount,
      origins,
      exportedAt: dump?.exportedAt || null,
    };
  });

  ipcMain.handle("shell:import-cookies-text", async (_e, raw: string) => {
    const parsed = ingestManualCookieText(raw);
    if (!parsed.ok) return parsed;
    const applied = await reimportAllIdentity();
    return { ...parsed, appliedCookies: applied.total };
  });

  ipcMain.handle("shell:import-localstorage-text", async (_e, raw: string) => {
    const parsed = ingestManualLocalStorageText(raw);
    if (!parsed.ok) return parsed;
    localStorageInjected.clear();
    for (const g of games) {
      const view = views.get(g.id);
      if (!view || view.webContents.isDestroyed()) continue;
      view.webContents.reload();
    }
    return parsed;
  });

  ipcMain.handle("shell:localstorage-status", () => {
    const dump = loadLocalStorageDump();
    const origins = Object.keys(dump);
    const keyCount = origins.reduce((n, o) => n + Object.keys(dump[o] || {}).length, 0);
    return { originCount: origins.length, keyCount, origins };
  });

  ipcMain.handle("shell:open-cookies-dialog", () => {
    expandShell(true);
    hideGameViews();
    return true;
  });

  ipcMain.handle("shell:close-cookies-dialog", () => {
    expandShell(false);
    layoutViews();
    return true;
  });
}

// Only disable GPU under Linux/WSLg (software path is what made the shell laggy).
// Native Windows builds keep hardware acceleration — same Chromium path as Chrome.
if (process.platform === "linux") {
  app.disableHardwareAcceleration();
}

// Do NOT force device-scale-factor: on Windows 150% DPI that would shrink pages
// vs Chrome at 100%. Leave DPI to the OS so BrowserViews match a normal browser.

process.on("uncaughtException", (err) => {
  bootLog(`uncaughtException: ${err?.stack || err}`);
  try {
    dialog.showErrorBox("DLE Scores crashed", String(err?.stack || err));
  } catch {
    // ignore
  }
});
process.on("unhandledRejection", (reason) => {
  bootLog(`unhandledRejection: ${String(reason)}`);
});

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      showMainWindow();
    }
  });

  app.whenReady().then(() => {
    bootLog(`ready platform=${process.platform} pkg=${app.getAppPath()}`);
    // Allow clipboard writes from game pages without gesture where possible
    session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => {
      if (
        permission === "clipboard-sanitized-write" ||
        permission === "clipboard-read"
      ) {
        cb(true);
        return;
      }
      cb(false);
    });

    try {
      // Close Chrome first if dump fails (Cookies DB lock). System Node, not Electron.
      runChromeCookieDump(bootLog);
      games = loadGamesConfig();
      dayState = loadDayState(games);
      registerIpc();
      createWindow();
      startClipboardWatch();

      // Preload all games except MapTap (duration achievements → load on tab select)
      let shellBooted = false;
      const onShellReady = () => {
        if (shellBooted) return;
        shellBooted = true;
        bootLog("shell did-finish-load");
        const first =
          games.find((g) => shouldPreload(g)) ?? games[0];
        if (first) setActiveGame(first.id);
        for (const g of games) {
          if (shouldPreload(g) && g.id !== first?.id) {
            ensureView(g);
          }
        }
        layoutViews();
        raiseShell();
        notifyShell();
        bootLog(
          `preloaded: ${games
            .filter(shouldPreload)
            .map((g) => g.id)
            .join(", ")}; lazy: ${games
            .filter((g) => !shouldPreload(g))
            .map((g) => g.id)
            .join(", ") || "none"}`
        );
      };
      shellView?.webContents.once("did-finish-load", onShellReady);
      if (shellView && !shellView.webContents.isLoading()) onShellReady();
    } catch (err) {
      bootLog(`startup failure: ${(err as Error)?.stack || err}`);
      dialog.showErrorBox("DLE Scores failed to start", String(err));
      app.quit();
    }
  });
}

app.on("window-all-closed", () => {
  stopWatchers();
  if (process.platform !== "darwin") app.quit();
});
