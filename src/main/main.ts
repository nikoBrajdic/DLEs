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
import { looksLikeWhatsAppWrapup, sanitizeShare } from "./share-format";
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

const CLIPBOARD_POLL_MS = 700;
const DONE_POLL_MS = 1800;
const AUTO_SHARE_COOLDOWN_MS = 8000;
/** Collapsed rail: only tab/button tips stick into the window. */
const RAIL_PEEK = 10;
const RAIL_LEFT_W = 56;
const RAIL_RIGHT_W = 52;
const RAIL_LEFT_H_DEFAULT = 292;
const RAIL_RIGHT_H_DEFAULT = 220;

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
let splashWindow: BrowserWindow | null = null;
/** Timestamp when splash content actually became visible (not just window created). */
let splashShownAt = 0;
const SPLASH_MIN_MS = 2200;
/** Left peek rail (game tabs). Right peek rail (tools + window controls + dialogs). */
let leftRail: BrowserView | null = null;
let rightRail: BrowserView | null = null;
let leftRailHover = false;
let rightRailHover = false;
/** Right rail goes full-window while wrap-up / settings dialogs are open. */
let modalOpen = false;
let leftRailHeight = RAIL_LEFT_H_DEFAULT;
let rightRailHeight = RAIL_RIGHT_H_DEFAULT;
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

function shellTargets(): Electron.WebContents[] {
  const out: Electron.WebContents[] = [];
  if (leftRail && !leftRail.webContents.isDestroyed()) out.push(leftRail.webContents);
  if (rightRail && !rightRail.webContents.isDestroyed()) out.push(rightRail.webContents);
  return out;
}

function raiseRails(): void {
  if (!mainWindow) return;
  try {
    if (leftRail) mainWindow.setTopBrowserView(leftRail);
    if (rightRail) mainWindow.setTopBrowserView(rightRail);
  } catch {
    // views may not be attached yet
  }
}

function makeRailView(): BrowserView {
  return new BrowserView({
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      zoomFactor: 1,
      backgroundThrottling: false,
    },
  });
}

function injectGameScrollbars(wc: Electron.WebContents): void {
  void wc.insertCSS(GAME_SCROLLBAR_CSS).catch(() => undefined);
  void wc.executeJavaScript(GAME_SCROLLBAR_JS, true).catch(() => undefined);
}

function rendererHtml(): string {
  return path.join(__dirname, "..", "renderer", "index.html");
}

function splashHtml(): string {
  return path.join(__dirname, "..", "renderer", "splash.html");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Lightweight splash. Must fully present before startup continues.
 * Cookie dump used to spawnSync and freeze the main process mid-present,
 * leaving a half-transparent Win11 frameless window.
 */
async function showSplash(): Promise<void> {
  if (splashWindow && !splashWindow.isDestroyed() && splashShownAt) return;

  splashWindow = new BrowserWindow({
    width: 720,
    height: 480,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    frame: false,
    transparent: false,
    // Win11 rounded frameless windows leave unpainted transparent regions.
    roundedCorners: false,
    // thickFrame:false causes incomplete client paints on Win11.
    thickFrame: true,
    hasShadow: true,
    show: false,
    alwaysOnTop: true,
    skipTaskbar: false,
    backgroundColor: "#1c1f26",
    paintWhenInitiallyHidden: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  splashWindow.setMenuBarVisibility(false);
  splashWindow.setSize(720, 480);
  splashWindow.center();

  await splashWindow.loadFile(splashHtml());
  // Wait until glyphs are in the DOM + two animation frames (full layout/paint).
  try {
    await splashWindow.webContents.executeJavaScript(
      `(() => new Promise((resolve) => {
        const wait = () => {
          if (document.documentElement.dataset.splashReady === "1") {
            requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)));
          } else {
            setTimeout(wait, 16);
          }
        };
        wait();
      }))()`,
      true
    );
  } catch {
    await sleep(80);
  }

  if (!splashWindow || splashWindow.isDestroyed()) return;
  // Force a solid opaque present of the full client area.
  splashWindow.setBackgroundColor("#1c1f26");
  splashWindow.setSize(720, 480);
  splashWindow.show();
  splashWindow.focus();
  try {
    await splashWindow.webContents.executeJavaScript(
      `(() => new Promise((r) => {
        document.documentElement.style.background = "#1c1f26";
        document.body.style.background = "#1c1f26";
        const fill = document.querySelector(".fill");
        if (fill) {
          fill.style.position = "fixed";
          fill.style.inset = "0";
          fill.style.width = "100vw";
          fill.style.height = "100vh";
          fill.style.background = "#1c1f26";
        }
        requestAnimationFrame(() => requestAnimationFrame(r));
      }))()`,
      true
    );
  } catch {
    await sleep(50);
  }
  // Extra present frames so DWM finishes the full opaque surface.
  await sleep(200);
  splashShownAt = Date.now();
  bootLog("splash painted");
}

function dismissSplash(): void {
  if (!splashWindow || splashWindow.isDestroyed()) {
    splashWindow = null;
    return;
  }
  try {
    splashWindow.close();
  } catch {
    // ignore
  }
  splashWindow = null;
  bootLog("splash dismissed");
}

function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const reveal = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (!mainWindow.isVisible()) {
      mainWindow.show();
    }
    mainWindow.maximize();
    mainWindow.focus();
    mainWindow.moveTop();
    windowMode = "maximized";
    layoutViews();
    setTimeout(() => layoutViews(), 50);
    setTimeout(() => layoutViews(), 250);
    dismissSplash();
    bootLog("window shown");
  };
  // Keep splash up for a beat so it isn't a one-frame flash after paint.
  const wait = splashShownAt
    ? Math.max(0, SPLASH_MIN_MS - (Date.now() - splashShownAt))
    : 0;
  if (wait > 0) setTimeout(reveal, wait);
  else reveal();
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    show: false,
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

  // Host window is empty — chrome lives in left/right peek rails.
  void mainWindow.loadURL(
    "data:text/html,<html><body style='margin:0;background:#1a1d23'></body></html>"
  );

  leftRail = makeRailView();
  rightRail = makeRailView();
  mainWindow.addBrowserView(leftRail);
  mainWindow.addBrowserView(rightRail);
  bootLog(`loading rails ${rendererHtml()}`);
  void leftRail.webContents.loadFile(rendererHtml(), { query: { rail: "left" } });
  void rightRail.webContents.loadFile(rendererHtml(), { query: { rail: "right" } });
  applyBrowserZoom(leftRail.webContents);
  applyBrowserZoom(rightRail.webContents);

  // Main window stays hidden under the splash until the first game paints
  // (see onShellReady). Safety reveal if boot stalls.
  setTimeout(() => {
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
      showMainWindow();
    }
  }, 14000);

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
    leftRail = null;
    rightRail = null;
    mainWindow = null;
    dismissSplash();
  });
}

function layoutViews(): void {
  if (!mainWindow) return;
  const [width, height] = mainWindow.getContentSize();
  // Games fill the entire window; rails only cover their peek/expanded strips.
  const gameBounds = { x: 0, y: 0, width, height };
  for (const [id, view] of views) {
    if (id === activeGameId) {
      view.setBounds(gameBounds);
      view.setAutoResize({ width: true, height: true });
    } else {
      view.setBounds({ x: 0, y: 0, width: 0, height: 0 });
    }
  }

  if (modalOpen && rightRail) {
    // Dialogs live on the right rail — take over the window while open.
    if (leftRail) leftRail.setBounds({ x: 0, y: 0, width: 0, height: 0 });
    rightRail.setBounds({ x: 0, y: 0, width, height });
    rightRail.setAutoResize({ width: true, height: true });
    raiseRails();
    return;
  }

  if (leftRail) {
    const w = leftRailHover ? RAIL_LEFT_W : RAIL_PEEK;
    const h = Math.min(leftRailHeight, height);
    const y = Math.max(0, Math.round((height - h) / 2));
    leftRail.setBounds({ x: 0, y, width: w, height: h });
    leftRail.setAutoResize({ width: false, height: false });
  }
  if (rightRail) {
    const w = rightRailHover ? RAIL_RIGHT_W : RAIL_PEEK;
    const h = Math.min(rightRailHeight, height);
    const y = Math.max(0, Math.round((height - h) / 2));
    rightRail.setBounds({ x: Math.max(0, width - w), y, width: w, height: h });
    rightRail.setAutoResize({ width: false, height: false });
  }
  raiseRails();
}

function setModalOpen(open: boolean): void {
  modalOpen = open;
  if (!open) {
    rightRailHover = false;
    leftRailHover = false;
  }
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
  raiseRails();
  notifyShell();
}

function notifyShell(): void {
  const payload = {
    games,
    dayState,
    activeGameId,
    windowMode,
    allDone: games.every((g) => dayState.scores[g.id]?.shareText),
  };
  for (const wc of shellTargets()) {
    wc.send("shell:state", payload);
  }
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
    for (const wc of shellTargets()) {
      wc.send("shell:all-done");
    }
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
    if (looksLikeWhatsAppWrapup(text)) {
      return { ok: false, reason: "wrapup-paste" };
    }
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
    setModalOpen(true);
    hideGameViews();
    notifyShell();
    return dayState;
  });

  ipcMain.handle("shell:close-wrapup", () => {
    setModalOpen(false);
    layoutViews();
    notifyShell();
    return true;
  });

  ipcMain.handle(
    "shell:rail-hover",
    (_e, side: "left" | "right", hovered: boolean) => {
      if (modalOpen) return false;
      if (side === "left") leftRailHover = Boolean(hovered);
      else rightRailHover = Boolean(hovered);
      layoutViews();
      return true;
    }
  );

  ipcMain.handle(
    "shell:rail-size",
    (_e, side: "left" | "right", height: number) => {
      const h = Math.max(60, Math.min(800, Math.round(Number(height) || 0)));
      if (side === "left") leftRailHeight = h;
      else rightRailHeight = h;
      layoutViews();
      return true;
    }
  );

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
    setModalOpen(true);
    hideGameViews();
    return true;
  });

  ipcMain.handle("shell:close-cookies-dialog", () => {
    setModalOpen(false);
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

  app.whenReady().then(async () => {
    bootLog(`ready platform=${process.platform} pkg=${app.getAppPath()}`);
    // Paint splash first; cookie dump must stay async so it can't freeze mid-present.
    try {
      await showSplash();
    } catch (err) {
      bootLog(`splash failed: ${err}`);
    }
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
      // Non-blocking spawn — keeps the splash compositor alive on Windows.
      await runChromeCookieDump(bootLog);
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
        bootLog("rails did-finish-load");
        const first =
          games.find((g) => shouldPreload(g)) ?? games[0];
        if (first) setActiveGame(first.id);
        for (const g of games) {
          if (shouldPreload(g) && g.id !== first?.id) {
            ensureView(g);
          }
        }
        layoutViews();
        raiseRails();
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

        // Keep splash until first game paints (min display time enforced in showMainWindow).
        let revealed = false;
        const revealMain = () => {
          if (revealed) return;
          revealed = true;
          showMainWindow();
        };
        const firstView = first ? views.get(first.id) : null;
        if (firstView && !firstView.webContents.isDestroyed()) {
          firstView.webContents.once("did-finish-load", () => {
            setTimeout(revealMain, 400);
          });
          if (!firstView.webContents.isLoading()) {
            setTimeout(revealMain, 400);
          }
        } else {
          setTimeout(revealMain, 800);
        }
      };
      const waitFor = rightRail?.webContents ?? leftRail?.webContents;
      waitFor?.once("did-finish-load", onShellReady);
      if (waitFor && !waitFor.isLoading()) onShellReady();
    } catch (err) {
      bootLog(`startup failure: ${(err as Error)?.stack || err}`);
      dismissSplash();
      dialog.showErrorBox("DLE Scores failed to start", String(err));
      app.quit();
    }
  });
}

app.on("window-all-closed", () => {
  stopWatchers();
  if (process.platform !== "darwin") app.quit();
});
