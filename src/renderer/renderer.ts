/* Renderer runs as a classic script (no bundler). Keep types local. */

interface GameConfig {
  id: string;
  name: string;
  url: string;
  favicon?: string;
}

interface GameDayScore {
  gameId: string;
  shareText: string | null;
  comment: string;
  done: boolean;
  capturedAt: string | null;
}

interface DayState {
  date: string;
  scores: Record<string, GameDayScore>;
  wrapUpOpened: boolean;
}

type WindowMode = "maximized" | "windowed" | "fullscreen";
type RailSide = "left" | "right";

interface ShellState {
  games: GameConfig[];
  dayState: DayState;
  activeGameId: string | null;
  windowMode: WindowMode;
  allDone: boolean;
}

interface DleApi {
  getState: () => Promise<ShellState>;
  selectTab: (gameId: string) => Promise<boolean>;
  minimize: () => Promise<void>;
  toggleMode: () => Promise<WindowMode>;
  close: () => Promise<void>;
  captureClipboard: (
    gameId?: string
  ) => Promise<{ ok: boolean; text?: string; reason?: string; assignedTo?: string }>;
  setComment: (gameId: string, comment: string) => Promise<DayState>;
  setShareText: (gameId: string, shareText: string) => Promise<DayState>;
  copyWrapup: (payload: string) => Promise<boolean>;
  openWrapup: () => Promise<DayState>;
  closeWrapup: () => Promise<boolean>;
  reloadActive: () => Promise<boolean>;
  cookiesExample: () => Promise<string>;
  cookiesStatus: () => Promise<{
    hasDump: boolean;
    source: string | null;
    cookieCount: number;
    origins: string[];
    exportedAt: string | null;
  }>;
  importCookiesText: (raw: string) => Promise<{
    ok: boolean;
    cookieCount?: number;
    origins?: string[];
    errors?: string[];
    appliedCookies?: number;
  }>;
  importLocalStorageText: (raw: string) => Promise<{
    ok: boolean;
    originCount?: number;
    keyCount?: number;
    errors?: string[];
  }>;
  localStorageStatus: () => Promise<{
    originCount: number;
    keyCount: number;
    origins: string[];
  }>;
  openCookiesDialog: () => Promise<boolean>;
  closeCookiesDialog: () => Promise<boolean>;
  reimportIdentity: () => Promise<{ total: number }>;
  setRailHover: (side: RailSide, hovered: boolean) => Promise<boolean>;
  reportRailSize: (side: RailSide, height: number) => Promise<boolean>;
  onState: (cb: (state: ShellState) => void) => () => void;
  onAllDone: (cb: () => void) => () => void;
}

function api(): DleApi {
  return (window as unknown as { dle: DleApi }).dle;
}

function railSide(): RailSide {
  const q = new URLSearchParams(location.search);
  return q.get("rail") === "right" ? "right" : "left";
}

const side = railSide();
let state: ShellState | null = null;
let toastTimer: number | undefined;
let leaveTimer = 0;

const railLeft = document.getElementById("rail-left")!;
const railRight = document.getElementById("rail-right")!;
const tabsEl = document.getElementById("tabs")!;
const statusEl = document.getElementById("status")!;
const wrapupEl = document.getElementById("wrapup") as HTMLDialogElement;
const wrapupList = document.getElementById("wrapup-list")!;
const wrapupToast = document.getElementById("wrapup-toast")!;
const cookiesEl = document.getElementById("cookies") as HTMLDialogElement;
const cookiesInput = document.getElementById("cookies-input") as HTMLTextAreaElement;
const localStorageInput = document.getElementById(
  "localstorage-input"
) as HTMLTextAreaElement;
const cookiesStatusEl = document.getElementById("cookies-status")!;
const modeBtn = document.getElementById("btn-mode");

document.body.dataset.rail = side;
if (side === "left") {
  railLeft.hidden = false;
  railRight.hidden = true;
} else {
  railLeft.hidden = true;
  railRight.hidden = false;
}

function showStatus(msg: string, ms = 2200): void {
  if (side !== "right") return;
  statusEl.textContent = msg;
  statusEl.hidden = false;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    statusEl.hidden = true;
  }, ms);
}

function tabDotClass(game: GameConfig): string {
  const score = state?.dayState.scores[game.id];
  if (score?.shareText) return "is-done";
  if (score?.done) return "is-ready";
  return "";
}

function faviconUrl(game: GameConfig): string {
  if (game.favicon) return game.favicon;
  try {
    return new URL("/favicon.ico", game.url).href;
  } catch {
    return "";
  }
}

function wireScrollFade(el: HTMLElement): void {
  if ((el as HTMLElement & { __dleScroll?: boolean }).__dleScroll) return;
  (el as HTMLElement & { __dleScroll?: boolean }).__dleScroll = true;
  let timer = 0;
  el.addEventListener(
    "scroll",
    () => {
      el.classList.add("is-scrolling");
      window.clearTimeout(timer);
      timer = window.setTimeout(() => el.classList.remove("is-scrolling"), 900);
    },
    { passive: true }
  );
}

function reportSize(): void {
  const el = side === "left" ? railLeft : railRight;
  const panel =
    side === "left"
      ? tabsEl
      : (document.querySelector(".rail-stack") as HTMLElement | null);
  const h = Math.ceil((panel || el).getBoundingClientRect().height) + 8;
  void api().reportRailSize(side, Math.max(h, 80));
}

function renderTabs(): void {
  if (!state || side !== "left") return;
  tabsEl.innerHTML = "";
  for (const game of state.games) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "tab" + (state.activeGameId === game.id ? " is-active" : "");
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-label", game.name);
    btn.title = game.name;
    btn.dataset.gameId = game.id;
    const dot = tabDotClass(game);
    const icon = faviconUrl(game);
    btn.innerHTML =
      `<span class="tab-dot ${dot}"></span>` +
      (icon
        ? `<img class="tab-favicon" src="${escapeHtml(icon)}" alt="" width="20" height="20" />`
        : `<span class="tab-favicon tab-favicon--fallback">${escapeHtml(
            game.name.slice(0, 1)
          )}</span>`);
    const img = btn.querySelector("img.tab-favicon") as HTMLImageElement | null;
    if (img) {
      img.addEventListener("error", () => {
        img.replaceWith(
          Object.assign(document.createElement("span"), {
            className: "tab-favicon tab-favicon--fallback",
            textContent: game.name.slice(0, 1),
          })
        );
      });
    }
    btn.addEventListener("click", () => {
      void api().selectTab(game.id);
    });
    tabsEl.appendChild(btn);
  }
  requestAnimationFrame(reportSize);
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Display-only: ⬜/⬛ often tofu in Electron mono fonts — paint CSS squares instead. */
function scoreTextHtml(raw: string): string {
  return escapeHtml(raw)
    .replace(/\u2B1C/g, '<span class="sq sq--w" aria-hidden="true"></span>')
    .replace(/\u2B1B/g, '<span class="sq sq--k" aria-hidden="true"></span>');
}

function applyState(next: ShellState): void {
  state = next;
  if (side === "left") renderTabs();
  if (side === "right" && modeBtn) {
    modeBtn.textContent = state.windowMode === "windowed" ? "⬜" : "▢";
    modeBtn.title =
      state.windowMode === "windowed"
        ? "Maximize"
        : state.windowMode === "fullscreen"
          ? "Exit fullscreen / maximize"
          : "Restore windowed";
  }
}

function buildWhatsAppMessage(): string {
  if (!state) return "";
  const blocks: string[] = [];
  for (const game of state.games) {
    const score = state.dayState.scores[game.id];
    const text = score?.shareText?.trim();
    if (!text) continue;
    const comment = score?.comment?.trim();
    blocks.push(comment ? `${text}\n${comment}` : text);
  }
  return blocks.length ? blocks.join("\n\n") + "\n" : "";
}

function renderWrapup(): void {
  if (!state || side !== "right") return;
  wrapupList.innerHTML = "";
  for (const game of state.games) {
    const score = state.dayState.scores[game.id];
    const card = document.createElement("section");
    card.className = "score-card";
    const title = document.createElement("h2");
    title.textContent = game.name;
    card.appendChild(title);

    if (score?.shareText) {
      const pre = document.createElement("pre");
      pre.className = "score-text";
      pre.innerHTML = scoreTextHtml(score.shareText);
      card.appendChild(pre);
    } else {
      const missing = document.createElement("p");
      missing.className = "score-missing";
      missing.textContent =
        "No share string yet — finish the game (auto-share) or copy it, then open Wrap-up.";
      card.appendChild(missing);
    }

    const label = document.createElement("label");
    label.textContent = "Comment (optional)";
    label.htmlFor = `comment-${game.id}`;
    const input = document.createElement("input");
    input.id = `comment-${game.id}`;
    input.type = "text";
    input.placeholder = "Quick note for the group…";
    input.value = score?.comment ?? "";
    input.addEventListener("change", () => {
      void api().setComment(game.id, input.value);
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        void api().setComment(game.id, input.value);
      }
    });
    card.appendChild(label);
    card.appendChild(input);
    wrapupList.appendChild(card);
  }
  wireScrollFade(wrapupList);
}

async function openWrapup(): Promise<void> {
  await api().openWrapup();
  document.body.classList.add("is-modal");
  renderWrapup();
  if (!wrapupEl.open) wrapupEl.showModal();
}

async function refreshCookiesStatus(): Promise<void> {
  const s = await api().cookiesStatus();
  const ls = await api().localStorageStatus();
  const cookiePart = s.hasDump
    ? `${s.cookieCount} cookies / ${s.origins.length} origins`
    : "no cookies";
  const lsPart = ls.keyCount
    ? `${ls.keyCount} localStorage keys / ${ls.originCount} origins`
    : "no localStorage";
  cookiesStatusEl.textContent = `On disk: ${cookiePart}; ${lsPart}`;
}

async function openCookies(): Promise<void> {
  await api().openCookiesDialog();
  document.body.classList.add("is-modal");
  await refreshCookiesStatus();
  if (!cookiesEl.open) cookiesEl.showModal();
}

function wireRailHover(el: HTMLElement): void {
  el.addEventListener("mouseenter", () => {
    window.clearTimeout(leaveTimer);
    el.classList.add("is-open");
    void api().setRailHover(side, true);
  });
  el.addEventListener("mouseleave", () => {
    window.clearTimeout(leaveTimer);
    leaveTimer = window.setTimeout(() => {
      if (document.body.classList.contains("is-modal")) return;
      el.classList.remove("is-open");
      void api().setRailHover(side, false);
    }, 220);
  });
}

function wireUi(): void {
  if (side === "left") {
    wireRailHover(railLeft);
    return;
  }

  wireRailHover(railRight);
  requestAnimationFrame(reportSize);

  document.getElementById("btn-min")!.addEventListener("click", () => {
    void api().minimize();
  });
  document.getElementById("btn-mode")!.addEventListener("click", () => {
    void api().toggleMode();
  });
  document.getElementById("btn-close")!.addEventListener("click", () => {
    void api().close();
  });
  document.getElementById("btn-reload")!.addEventListener("click", () => {
    void api().reloadActive();
  });
  document.getElementById("btn-wrapup")!.addEventListener("click", async () => {
    const res = await api().captureClipboard();
    if (res.ok) showStatus("Captured share string");
    else if (res.reason && res.reason !== "empty-clipboard") {
      showStatus("Capture skipped");
    }
    await openWrapup();
  });
  document.getElementById("btn-cookies")!.addEventListener("click", () => {
    void openCookies();
  });
  document.getElementById("cookies-cancel")!.addEventListener("click", async () => {
    cookiesEl.close();
    document.body.classList.remove("is-modal");
    await api().closeCookiesDialog();
  });
  document.getElementById("cookies-example")!.addEventListener("click", async () => {
    cookiesInput.value = await api().cookiesExample();
  });
  document.getElementById("cookies-import")!.addEventListener("click", async () => {
    const cookieRaw = cookiesInput.value.trim();
    const lsRaw = localStorageInput.value.trim();
    if (!cookieRaw && !lsRaw) {
      showStatus("Paste cookies and/or localStorage JSON first");
      return;
    }
    const parts: string[] = [];
    if (cookieRaw) {
      const res = await api().importCookiesText(cookieRaw);
      if (!res.ok) {
        showStatus(res.errors?.join("; ") || "Cookie import failed");
        return;
      }
      parts.push(`${res.cookieCount} cookies`);
    }
    if (lsRaw) {
      const res = await api().importLocalStorageText(lsRaw);
      if (!res.ok) {
        showStatus(res.errors?.join("; ") || "localStorage import failed");
        return;
      }
      parts.push(`${res.keyCount} LS keys`);
    }
    showStatus(`Imported ${parts.join(" + ")}`);
    await refreshCookiesStatus();
    cookiesEl.close();
    document.body.classList.remove("is-modal");
    await api().closeCookiesDialog();
  });
  cookiesEl.addEventListener("close", () => {
    document.body.classList.remove("is-modal");
    void api().closeCookiesDialog();
  });
  document.getElementById("wrapup-cancel")!.addEventListener("click", async () => {
    wrapupEl.close();
    document.body.classList.remove("is-modal");
    await api().closeWrapup();
  });
  document.getElementById("wrapup-copy")!.addEventListener("click", async () => {
    if (state) {
      for (const game of state.games) {
        const input = document.getElementById(`comment-${game.id}`) as HTMLInputElement | null;
        if (input) await api().setComment(game.id, input.value);
      }
    }
    const payload = buildWhatsAppMessage();
    await api().copyWrapup(payload);
    wrapupToast.hidden = false;
    window.setTimeout(() => {
      wrapupToast.hidden = true;
    }, 1600);
    showStatus("WhatsApp message copied");
  });

  wrapupEl.addEventListener("close", () => {
    document.body.classList.remove("is-modal");
    void api().closeWrapup();
  });
}

async function boot(): Promise<void> {
  wireUi();
  const initial = await api().getState();
  applyState(initial);
  api().onState((s: ShellState) => {
    applyState(s);
    if (side === "right" && wrapupEl.open) renderWrapup();
  });
  if (side === "right") {
    api().onAllDone(() => {
      showStatus("All games captured — opening wrap-up");
      void openWrapup();
    });
  }
}

void boot();
