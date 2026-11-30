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
  loadAppSettings,
  setDisabledGameIds,
  type AppSettings,
} from "./app-settings";
import {
  loadDayState,
  updateGameScore,
} from "./persistence";
import {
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
  localStorageForOrigin,
} from "./chrome-identity";
import { runTranscript } from "../results/report";
import { tryDismissConsent } from "./consent-dismiss";
import { CONSENT_AND_ADS_JS, GAME_PAGE_PATCHES, hardenGameSession } from "./game-page-harden";
import type { DayState, GameConfig, WindowMode } from "../shared/types";

// Quantcast Choice stores consent on third-party domains; Chromium's
// phase-out makes Accept all vanish on the next launch otherwise.
// FedCm: Google Identity Services buttons with use_fedcm_for_button do
 // nothing in Electron — force classic GSI popup instead (Dokle login).
app.commandLine.appendSwitch(
  "disable-features",
  [
    "ThirdPartyCookiePhaseout",
    "BlockThirdPartyCookies",
    "FedCm",
    "FedCmWithoutThirdPartyCookies",
    "FedCmIdpSigninStatusApi",
  ].join(",")
);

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

const DONE_POLL_MS = 1800;
const AUTO_SHARE_COOLDOWN_MS = 8000;
/** Collapsed rail: only tab/button tips stick into the window. */
const RAIL_PEEK = 10;
const RAIL_LEFT_W = 56;
const RAIL_RIGHT_W = 52;
const RAIL_LEFT_H_DEFAULT = 400;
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
/** Full catalog from packaged games.json. */
let catalog: GameConfig[] = [];
/** Enabled games only (catalog minus settings.disabledGameIds). */
let games: GameConfig[] = [];
let appSettings: AppSettings = { disabledGameIds: [] };
let dayState: DayState;
let activeGameId: string | null = null;
let windowMode: WindowMode = "maximized";
const views = new Map<string, BrowserView>();
/** Last raw share text we ingested (avoid one-shot re-reads). */
let lastClipboard = "";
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

/**
 * Dokle's Google button is GSI renderButton with use_fedcm_for_button.
 * FedCM is a no-op in Electron — force classic popup mode when GSI loads.
 */
const DOKLE_GSI_PATCH_JS = `
(() => {
  if (window.__dleDokleGsi) return "already";
  window.__dleDokleGsi = true;
  const patchGoogle = () => {
    const id = window.google && window.google.accounts && window.google.accounts.id;
    if (!id || id.__dlePatched) return !!id;
    const init = id.initialize.bind(id);
    id.initialize = (cfg) =>
      init(Object.assign({}, cfg, { use_fedcm_for_button: false, ux_mode: "popup" }));
    id.__dlePatched = true;
    return true;
  };
  if (!patchGoogle()) {
    let n = 0;
    const t = setInterval(() => {
      n += 1;
      if (patchGoogle() || n > 200) clearInterval(t);
    }, 50);
  }
  return "watching";
})()
`;

/**
 * Games call navigator.clipboard.writeText inside their Share handlers.
 * We intercept that call in-page: mirror the intended text to window.__dleLastShare
 * (attribution is definitive for that BrowserView) and treat a failed OS clipboard
 * write as success so the game UI can still show COPIED.
 */
const SHARE_HOOK_JS = `
(() => {
  if (window.__dleShareHook) return "already";
  window.__dleShareHook = true;
  window.__dleLastShare = null;
  window.__dleLastShareAt = 0;
  try {
    const clip = navigator.clipboard;
    if (!clip || typeof clip.writeText !== "function") return "no-clipboard";
    const orig = clip.writeText.bind(clip);
    clip.writeText = async (text) => {
      const s = String(text ?? "");
      window.__dleLastShare = s;
      window.__dleLastShareAt = Date.now();
      try {
        return await orig(s);
      } catch (e) {
        // OS clipboard blocked — keep __dleLastShare for the app.
        return undefined;
      }
    };
  } catch (e) {
    return "hook-failed";
  }
  return "hooked";
})()
`;

function injectGameScrollbars(wc: Electron.WebContents): void {
  void wc.insertCSS(GAME_SCROLLBAR_CSS).catch(() => undefined);
  void wc.executeJavaScript(GAME_SCROLLBAR_JS, true).catch(() => undefined);
  void wc.executeJavaScript(SHARE_HOOK_JS, true).catch(() => undefined);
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
 * Keep the main process free during present — any sync work mid-show
 * leaves a half-transparent Win11 frameless window.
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
    // Transparent so CSS border-radius: 10px can clip the corners.
    transparent: true,
    roundedCorners: false,
    thickFrame: true,
    hasShadow: true,
    show: false,
    alwaysOnTop: true,
    skipTaskbar: false,
    backgroundColor: "#00000000",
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
  splashWindow.setSize(720, 480);
  splashWindow.show();
  splashWindow.focus();
  try {
    await splashWindow.webContents.executeJavaScript(
      `(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))()`,
      true
    );
  } catch {
    await sleep(50);
  }
  await sleep(120);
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

  // Each BrowserView adds its own close/resize listeners to the window.
  mainWindow.setMaxListeners(64);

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

  const placeRail = (
    rail: BrowserView | null,
    side: "left" | "right",
    hovered: boolean,
    contentH: number
  ) => {
    if (!rail) return;
    const expanded = side === "left" ? RAIL_LEFT_W : RAIL_RIGHT_W;
    const w = hovered ? expanded : RAIL_PEEK;
    const h = Math.min(contentH, height);
    const y = Math.max(0, Math.round((height - h) / 2));
    const x = side === "left" ? 0 : Math.max(0, width - w);
    rail.setBounds({ x, y, width: w, height: h });
    rail.setAutoResize({ width: false, height: false });
  };
  placeRail(leftRail, "left", leftRailHover, leftRailHeight);
  placeRail(rightRail, "right", rightRailHover, rightRailHeight);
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
    const p = String(permission);
    // Clipboard + anything Google Sign-In / FedCM may probe.
    if (
      p === "clipboard-sanitized-write" ||
      p === "clipboard-read" ||
      p === "identity-credentials-get" ||
      p === "openid" ||
      p === "local-fonts"
    ) {
      cb(true);
      return;
    }
    // Deny capture devices; log anything unexpected for debugging auth.
    if (
      p === "media" ||
      p === "mediaKeySystem" ||
      p === "display-capture" ||
      p === "geolocation" ||
      p === "notifications"
    ) {
      cb(false);
      return;
    }
    bootLog(`permission allow (game session): ${p}`);
    cb(true);
  });
}

function shouldPreload(game: GameConfig): boolean {
  return game.preload !== false;
}

/** Google / Supabase OAuth (and return-to-game) popups — same partition as the game. */
function isOAuthPopupUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return (
      host === "accounts.google.com" ||
      host.endsWith(".google.com") ||
      host.endsWith(".googleusercontent.com") ||
      host.endsWith(".supabase.co") ||
      host === "dokle.eu" ||
      host.endsWith(".dokle.eu")
    );
  } catch {
    return false;
  }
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

async function hardenGamePage(gameId: string, wc: Electron.WebContents): Promise<void> {
  if (wc.isDestroyed()) return;
  // Share hook first so a quick manual Share still lands in __dleLastShare.
  try {
    await wc.executeJavaScript(SHARE_HOOK_JS, true);
  } catch {
    // ignore
  }
  // Dokle: GSI initialize() defaults to FedCM; patch to classic popup before/as it loads.
  if (gameId === "dokle") {
    try {
      await wc.executeJavaScript(DOKLE_GSI_PATCH_JS, true);
    } catch {
      // ignore
    }
  }
  const patch = GAME_PAGE_PATCHES[gameId];
  if (patch) {
    try {
      await wc.executeJavaScript(patch, true);
    } catch {
      // ignore
    }
  }
  // Ad/CMP hide + Accept watcher must run on every navigation (flags reset per document).
  try {
    await wc.executeJavaScript(CONSENT_AND_ADS_JS, true);
  } catch {
    // ignore
  }
  if (consentDismissed.has(gameId)) return;
  const hit = await tryDismissConsent(collectFrames(wc));
  if (hit && hit !== "watching" && hit !== "already") {
    consentDismissed.add(gameId);
    bootLog(`consent dismissed ${gameId}: ${hit}`);
    const t = consentTimers.get(gameId);
    if (t) clearInterval(t);
    consentTimers.delete(gameId);
    // Let Quantcast finish writing euconsent-v2 / addtl_consent, then flush.
    setTimeout(() => {
      try {
        void wc.session.cookies.flushStore();
      } catch {
        // ignore
      }
    }, 800);
  }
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
    void hardenGamePage(game.id, wc);
  }, 750);
  consentTimers.set(game.id, timer);
}

function ensureView(game: GameConfig): BrowserView {
  const existing = views.get(game.id);
  if (existing) return existing;

  const partition = `persist:game-${game.id}`;
  const gameSession = session.fromPartition(partition);
  allowClipboard(gameSession);
  hardenGameSession(gameSession);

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
  view.webContents.on("dom-ready", () => {
    void hardenGamePage(game.id, view.webContents);
  });
  view.webContents.on("did-finish-load", () => {
    applyBrowserZoom(view.webContents);
    injectGameScrollbars(view.webContents);
    startConsentPolling(game, view.webContents);
    void hardenGamePage(game.id, view.webContents);
    if (localStorageInjected.has(game.id)) return;
    void (async () => {
      try {
        const origin = new URL(game.url).origin;
        const ls = localStorageForOrigin(origin);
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
  // Allow Google / Supabase OAuth popups in the same persist partition so the
  // session lands in this game's cookies (Dokle and any future OAuth games).
  // GSI often opens about:blank first, then navigates to accounts.google.com —
  // denying blank kills the login with no visible error.
  view.webContents.setWindowOpenHandler(({ url }) => {
    const blank = !url || url === "about:blank";
    const allowBlank = blank && game.id === "dokle";
    if (!allowBlank && !isOAuthPopupUrl(url)) {
      bootLog(`popup denied ${game.id}: ${String(url).slice(0, 120)}`);
      return { action: "deny" };
    }
    bootLog(`oauth popup ${game.id}: ${String(url).slice(0, 120)}`);
    return {
      action: "allow",
      overrideBrowserWindowOptions: {
        width: 560,
        height: 760,
        autoHideMenuBar: true,
        parent: mainWindow ?? undefined,
        webPreferences: {
          partition,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      },
    };
  });
  view.webContents.on("did-create-window", (child, details) => {
    bootLog(
      `did-create-window ${game.id}: ${String(details.url || "").slice(0, 120)}`
    );
    child.setMenuBarVisibility(false);
    // Keep OAuth child in the same partition (already set); log failures.
    child.webContents.on("did-fail-load", (_e, code, desc, url) => {
      bootLog(`oauth child fail ${game.id}: ${code} ${desc} ${url}`);
    });
  });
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
    catalog,
    disabledGameIds: appSettings.disabledGameIds,
    dayState,
    activeGameId,
    windowMode,
  };
  for (const wc of shellTargets()) {
    wc.send("shell:state", payload);
  }
}

function destroyGameView(gameId: string): void {
  const doneT = doneTimers.get(gameId);
  if (doneT) clearInterval(doneT);
  doneTimers.delete(gameId);
  const consentT = consentTimers.get(gameId);
  if (consentT) clearInterval(consentT);
  consentTimers.delete(gameId);
  autoShareAt.delete(gameId);
  identityImported.delete(gameId);
  localStorageInjected.delete(gameId);
  consentDismissed.delete(gameId);
  const view = views.get(gameId);
  if (!view) return;
  try {
    mainWindow?.removeBrowserView(view);
  } catch {
    // ignore
  }
  try {
    if (!view.webContents.isDestroyed()) view.webContents.close();
  } catch {
    // ignore
  }
  views.delete(gameId);
}

/** Filter catalog → `games` from settings (no view side-effects). */
function syncGamesFromSettings(): void {
  const disabled = new Set(appSettings.disabledGameIds);
  let enabled = catalog.filter((g) => !disabled.has(g.id));
  // Never disable every game — keep at least the first catalog entry.
  if (!enabled.length && catalog.length) {
    enabled = [catalog[0]];
    appSettings = setDisabledGameIds(catalog.slice(1).map((g) => g.id));
  }
  games = enabled;
}

/** Recompute enabled games; tear down disabled views; fix active tab. */
function applyEnabledGames(): void {
  syncGamesFromSettings();
  for (const id of [...views.keys()]) {
    if (!games.some((g) => g.id === id)) destroyGameView(id);
  }
  if (!games.some((g) => g.id === activeGameId)) {
    const next = games[0];
    if (next && mainWindow) {
      setActiveGame(next.id);
      return;
    }
    activeGameId = next?.id ?? null;
  }
  notifyShell();
}

type CaptureSource = "hook" | "clipboard";

/**
 * Persist a sanitized share string into today's day-state.
 * Day-state is the source of truth — do not treat the OS clipboard as a stash.
 *
 * `source: "hook"` — text came from that game's own page (`navigator.clipboard.writeText`
 *  intercepted in its BrowserView). Attribution is definitive; no pattern guess.
 * `source: "clipboard"` — OS clipboard fallback; require clipboardPatterns match.
 */
function captureShare(
  gameId: string,
  text: string,
  source: CaptureSource = "clipboard",
  markDone = true
): void {
  const trimmed = text.trim();
  if (!trimmed) return;
  const game = games.find((g) => g.id === gameId);

  if (source === "clipboard") {
    if (looksLikeWhatsAppWrapup(trimmed)) {
      bootLog(`skip capture ${gameId}: looks like wrap-up paste`);
      return;
    }
    if (game && !matchesGameClipboard(trimmed, game)) {
      bootLog(`skip capture ${gameId}: clipboard does not match game patterns`);
      return;
    }
  } else if (looksLikeWhatsAppWrapup(trimmed)) {
    // Hooked writes are per-page; still ignore an accidental multi-game paste.
    const others = games.filter(
      (g) => g.id !== gameId && matchesGameClipboard(trimmed, g)
    );
    if (others.length >= 1) {
      bootLog(
        `skip capture ${gameId}: hooked text also matches ${others.map((g) => g.id).join(",")}`
      );
      return;
    }
  }

  const cleaned = sanitizeShare(gameId, trimmed);
  if (!cleaned.trim()) {
    bootLog(`skip capture ${gameId}: sanitizer produced empty string`);
    return;
  }
  dayState = updateGameScore(dayState, gameId, {
    shareText: cleaned,
    done: markDone,
    capturedAt: new Date().toISOString(),
  });
  lastClipboard = trimmed;
  notifyShell();
  bootLog(`captured ${gameId} via ${source}: ${cleaned.split("\n")[0]}…`);

  if (games.every((g) => dayState.scores[g.id]?.shareText)) {
    for (const wc of shellTargets()) {
      wc.send("shell:all-done");
    }
  }
}

type HookedShare = { text: string | null; at: number };

async function readHookedShare(game: GameConfig): Promise<HookedShare> {
  const view = views.get(game.id);
  if (!view || view.webContents.isDestroyed()) return { text: null, at: 0 };
  try {
    const info = (await view.webContents.executeJavaScript(
      `({ text: window.__dleLastShare || null, at: window.__dleLastShareAt || 0 })`,
      true
    )) as HookedShare;
    return {
      text: info?.text ? String(info.text) : null,
      at: Number(info?.at) || 0,
    };
  } catch {
    return { text: null, at: 0 };
  }
}

async function clearHookedShare(game: GameConfig): Promise<void> {
  const view = views.get(game.id);
  if (!view || view.webContents.isDestroyed()) return;
  try {
    await view.webContents.executeJavaScript(
      `window.__dleLastShare = null; window.__dleLastShareAt = 0; true`,
      true
    );
  } catch {
    // ignore
  }
}

/**
 * After we click Share on this game: any fresh hooked write on THAT page is
 * definitive. OS clipboard is only a patterned fallback.
 */
async function readShareAfterClick(
  game: GameConfig,
  baselineClip: string,
  hookAtBefore: number
): Promise<{ text: string; source: CaptureSource } | null> {
  for (let i = 0; i < 12; i++) {
    await new Promise((r) => setTimeout(r, 250));
    const hooked = await readHookedShare(game);
    if (hooked.text && hooked.at > hookAtBefore) {
      return { text: hooked.text, source: "hook" };
    }
    const clip = readClipboardText();
    if (
      clip &&
      clip !== baselineClip &&
      !looksLikeWhatsAppWrapup(clip) &&
      matchesGameClipboard(clip, game)
    ) {
      return { text: clip, source: "clipboard" };
    }
  }
  return null;
}

/** Ingest existing hooked share (trusted) or patterned clipboard fallback. */
async function tryIngestExistingShare(game: GameConfig): Promise<boolean> {
  if (dayState.scores[game.id]?.shareText) return true;
  const hooked = await readHookedShare(game);
  if (hooked.text) {
    captureShare(game.id, hooked.text, "hook");
    if (dayState.scores[game.id]?.shareText) return true;
  }
  const clip = readClipboardText();
  if (clip && clip !== lastClipboard) {
    captureShare(game.id, clip, "clipboard");
    if (dayState.scores[game.id]?.shareText) return true;
  }
  return false;
}

/** Farflung opens on its landing page once today is finished; the Share button lives in the results view behind this one. */
async function revealFinishedResults(game: GameConfig): Promise<void> {
  if (game.id !== "farflung") return;
  const view = views.get(game.id);
  if (!view || view.webContents.isDestroyed()) return;
  try {
    const clicked = await view.webContents.executeJavaScript(
      `(() => {
        if (document.querySelector("button.camp-share")) return false;
        const b = Array.from(document.querySelectorAll("button")).find((x) =>
          /^view today.?s results$/i.test((x.textContent || "").replace(/\\s+/g, " ").trim()));
        if (!b) return false;
        b.click();
        return true;
      })()`,
      true
    );
    if (clicked) await sleep(1500);
  } catch {
    // page may still be loading
  }
}

async function clickShareButton(game: GameConfig): Promise<boolean> {
  const view = views.get(game.id);
  if (!view || view.webContents.isDestroyed()) return false;
  await revealFinishedResults(game);
  const selector = JSON.stringify(game.shareButtonSelector);
  try {
    return Boolean(
      await view.webContents.executeJavaScript(
        `(() => {
          const isShareLabel = (x) => {
            const t = (x.textContent || "").replace(/\\s+/g, " ").trim();
            return /^(share|share link|share result|share my score|copied!?|podijeli rezultat|podeli rezultat|kopirano!?)$/i.test(t)
              || /^share\\b/i.test(t)
              || /^podijeli\\b/i.test(t)
              || /^podeli\\b/i.test(t);
          };
          // Prefer labeled Share buttons so broad CSS selectors cannot
          // click help / how-to-play controls (Magnitudle tutorial bug).
          const byText = Array.from(document.querySelectorAll("button")).find(isShareLabel);
          if (byText) { byText.click(); return true; }
          // Majority / GuessMyArt / Dokle: class is definitive.
          const byClass = document.querySelector(
            "button.recap__share, button.share-btn, pre.share + .row button, button.camp-share, #share-button"
          );
          if (byClass) { byClass.click(); return true; }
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

async function autoShareIfNeeded(
  game: GameConfig,
  force = false
): Promise<void> {
  if (dayState.scores[game.id]?.shareText) return;
  // User (or a prior click) may already have produced share text via the hook.
  if (await tryIngestExistingShare(game)) return;
  const last = autoShareAt.get(game.id) ?? 0;
  if (!force && Date.now() - last < AUTO_SHARE_COOLDOWN_MS) return;
  autoShareAt.set(game.id, Date.now());
  bootLog(`auto-share attempt ${game.id}${force ? " (forced)" : ""}`);
  const baseline = readClipboardText();
  await clearHookedShare(game);
  const clicked = await clickShareButton(game);
  if (!clicked) {
    bootLog(`auto-share: button not found ${game.id}`);
    return;
  }
  // Fresh hooked write on this page is definitive (at > 0 after clear).
  const got = await readShareAfterClick(game, baseline, 0);
  if (got) {
    captureShare(game.id, got.text, got.source);
    return;
  }
  bootLog(`auto-share: share text not available yet for ${game.id}`);
}

async function gameLooksDone(game: GameConfig): Promise<boolean> {
  if (dayState.scores[game.id]?.done) return true;
  const view = views.get(game.id);
  if (!view || view.webContents.isDestroyed()) return false;
  try {
    const selectors = JSON.stringify([...game.doneSelectors]);
    const code = DONE_PROBE.replace("__SELECTORS__", selectors);
    return Boolean(await view.webContents.executeJavaScript(code, true));
  } catch {
    return false;
  }
}

/**
 * Before opening wrap-up: for every game missing day-state share text that
 * looks finished, ingest hooked/clipboard text or force-click Share once.
 * Sequential so OS clipboard baselines do not race across games.
 */
async function captureMissingSharesForWrapup(): Promise<void> {
  const missing = games.filter((g) => !dayState.scores[g.id]?.shareText);
  if (!missing.length) return;
  bootLog(`wrap-up: filling ${missing.length} missing share(s)`);
  for (const game of missing) {
    const view = views.get(game.id);
    if (!view || view.webContents.isDestroyed()) {
      bootLog(`wrap-up: skip ${game.id} (no view loaded)`);
      continue;
    }
    if (await tryIngestExistingShare(game)) continue;
    if (!(await gameLooksDone(game))) {
      bootLog(`wrap-up: skip ${game.id} (results UI not visible)`);
      continue;
    }
    dayState = updateGameScore(dayState, game.id, { done: true });
    await autoShareIfNeeded(game, true);
  }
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
    if (b.getClientRects().length === 0) return false;
    const t = (b.textContent || "").replace(/\\s+/g, " ").trim();
    return /^(share|share link|share result|share my score|copied!?|podijeli rezultat|podeli rezultat|kopirano!?|view today.?s results)$/i.test(t);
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
        // Pick up a manual Share click (hooked writeText) before/without auto-click.
        void (async () => {
          if (await tryIngestExistingShare(game)) return;
          await autoShareIfNeeded(game);
        })();
      }
    } catch {
      // page may still be loading
    }
  }, DONE_POLL_MS);
  doneTimers.set(game.id, timer);
}

function stopWatchers(): void {
  for (const t of doneTimers.values()) clearInterval(t);
  doneTimers.clear();
  for (const t of consentTimers.values()) clearInterval(t);
  consentTimers.clear();
}

function registerIpc(): void {
  ipcMain.handle("shell:get-state", () => ({
    games,
    catalog,
    disabledGameIds: appSettings.disabledGameIds,
    dayState,
    activeGameId,
    windowMode,
  }));

  ipcMain.handle("shell:set-disabled-games", (_e, ids: string[]) => {
    const list = Array.isArray(ids)
      ? ids.filter((id) => typeof id === "string" && catalog.some((g) => g.id === id))
      : [];
    appSettings = setDisabledGameIds(list);
    applyEnabledGames();
    // Preload newly enabled games in the background.
    for (const g of games) {
      if (shouldPreload(g) && !views.has(g.id)) ensureView(g);
    }
    layoutViews();
    raiseRails();
    bootLog(`settings: disabled=${appSettings.disabledGameIds.join(",") || "(none)"}`);
    return {
      games,
      catalog,
      disabledGameIds: appSettings.disabledGameIds,
    };
  });

  ipcMain.handle("shell:open-settings", () => {
    setModalOpen(true);
    hideGameViews();
    notifyShell();
    return {
      catalog,
      disabledGameIds: appSettings.disabledGameIds,
    };
  });

  ipcMain.handle("shell:close-settings", () => {
    setModalOpen(false);
    layoutViews();
    notifyShell();
    return true;
  });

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

  /**
   * Optional one-shot: if the active game still lacks a score and the clipboard
   * currently holds that game's share text, stash it into day-state.
   * Never reassigns wrap-up pastes or other games' strings to the wrong slot.
   */
  ipcMain.handle("shell:capture-clipboard", async (_e, gameId?: string) => {
    const id = gameId || activeGameId;
    if (!id) return { ok: false, reason: "no-active-game" };
    const game = games.find((g) => g.id === id);
    if (!game) return { ok: false, reason: "unknown-game" };
    if (dayState.scores[id]?.shareText) {
      return { ok: true, text: dayState.scores[id].shareText, already: true };
    }
    if (await tryIngestExistingShare(game)) {
      return { ok: true, text: dayState.scores[id]?.shareText || "" };
    }
    return { ok: false, reason: "no-match" };
  });

  ipcMain.handle(
    "shell:set-comment",
    (_e, gameId: string, comment: string) => {
      dayState = updateGameScore(dayState, gameId, { comment });
      notifyShell();
      return dayState;
    }
  );

  ipcMain.handle("shell:copy-wrapup", (_e, payload: string) => {
    clipboard.writeText(payload);
    lastClipboard = payload;
    return true;
  });

  ipcMain.handle("shell:open-wrapup", async () => {
    await captureMissingSharesForWrapup();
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

  ipcMain.handle("shell:parse-transcript", async () => {
    const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
    const pick = async <T extends Electron.OpenDialogReturnValue | Electron.SaveDialogReturnValue>(
      run: (w: BrowserWindow) => Promise<T>,
      fallback: () => Promise<T>
    ) => (win ? run(win) : fallback());
    try {
      const open = await pick(
        (w) =>
          dialog.showOpenDialog(w, {
            title: "Choose the WhatsApp chat export",
            properties: ["openFile"],
            filters: [
              { name: "WhatsApp export (.txt)", extensions: ["txt"] },
              { name: "All files", extensions: ["*"] },
            ],
          }),
        () => dialog.showOpenDialog({ properties: ["openFile"] })
      );
      if (open.canceled || !open.filePaths[0]) return { ok: false, canceled: true };
      const inputPath = open.filePaths[0];
      const text = fs.readFileSync(inputPath, "utf8");
      const run = runTranscript(text, { fileName: path.basename(inputPath) });
      if (!run.rows.length) {
        return { ok: false, reason: "No game results found in this file." };
      }
      if (!run.yyyymm) return { ok: false, reason: "Could not tell which month this export covers." };

      const resultsDir = app.isPackaged
        ? path.join(app.getPath("userData"), "results")
        : path.join(app.getAppPath(), "results");
      fs.mkdirSync(resultsDir, { recursive: true });
      const detailedPath = path.join(resultsDir, `${run.yyyymm}.csv`);
      const logPath = path.join(resultsDir, `${run.yyyymm}.unparsed.log`);
      fs.writeFileSync(detailedPath, run.detailedCsv, "utf8");
      fs.writeFileSync(logPath, run.unparsedLog, "utf8");

      const save = await pick(
        (w) =>
          dialog.showSaveDialog(w, {
            title: "Save the results CSV",
            defaultPath: path.join(path.dirname(inputPath), `${run.yyyymm}-sheet.csv`),
            filters: [{ name: "CSV", extensions: ["csv"] }],
          }),
        () => dialog.showSaveDialog({ defaultPath: `${run.yyyymm}-sheet.csv` })
      );
      const sheetPath = save.canceled ? undefined : (save as Electron.SaveDialogReturnValue).filePath;
      if (sheetPath) fs.writeFileSync(sheetPath, run.sheetCsv, "utf8");
      return {
        ok: true,
        month: run.yyyymm,
        rows: run.rows.length,
        unparsed: run.unparsed.length,
        warnings: run.sheetWarnings.length,
        sheetPath: sheetPath || null,
        detailedPath,
        logPath,
      };
    } catch (err) {
      return { ok: false, reason: err instanceof Error ? err.message : String(err) };
    }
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
    // Paint splash first — no sync startup work until it has presented.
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
      // Identity comes from the in-app Cookies/localStorage dialog (Chrome ABE
      // blocks automatic profile reads). See IMPORT-BROWSER-IDENTITY.md.
      catalog = loadGamesConfig();
      appSettings = loadAppSettings();
      // Drop stale disabled ids that are no longer in the catalog.
      appSettings = setDisabledGameIds(
        appSettings.disabledGameIds.filter((id) =>
          catalog.some((g) => g.id === id)
        )
      );
      syncGamesFromSettings();
      // Keep day-state rows for the full catalog so re-enabling a game restores scores.
      dayState = loadDayState(catalog);
      registerIpc();
      createWindow();
      // No continuous clipboard watch — day-state is the score stash.
      // Share clicks do a one-shot clipboard read into day-state only.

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
