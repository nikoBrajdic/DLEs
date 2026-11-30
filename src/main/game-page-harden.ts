/**
 * Keep daily-game BrowserViews playable: persist CMP consent where possible,
 * block ad networks, and strip leftover consent/ad chrome from the DOM.
 */
import type { Session } from "electron";

/** Ad / tracker hosts — not the CMP itself (Choice needs to write consent). */
const AD_URL_FILTERS = [
  "*://*.mediavine.com/*",
  "*://*.mv-cdn.com/*",
  "*://*.mvdn.delivery/*",
  "*://*.vntsm.com/*",
  "*://hb.vntsm.com/*",
  "*://*.doubleclick.net/*",
  "*://*.googlesyndication.com/*",
  "*://*.googleadservices.com/*",
  "*://*.googletagservices.com/*",
  "*://*.amazon-adsystem.com/*",
  "*://*.adnxs.com/*",
  "*://*.adsrvr.org/*",
  "*://*.pubmatic.com/*",
  "*://*.openx.net/*",
  "*://*.rubiconproject.com/*",
  "*://*.casalemedia.com/*",
  "*://*.criteo.com/*",
  "*://*.criteo.net/*",
  "*://*.taboola.com/*",
  "*://*.outbrain.com/*",
  "*://securepubads.g.doubleclick.net/*",
  "*://pagead2.googlesyndication.com/*",
  "*://tpc.googlesyndication.com/*",
];

const hardenedSessions = new WeakSet<object>();

/**
 * Block ad creative / auction traffic on a game partition.
 * Call once per Session (idempotent).
 */
export function hardenGameSession(ses: Session): void {
  const key = ses as unknown as object;
  if (hardenedSessions.has(key)) return;
  hardenedSessions.add(key);

  ses.webRequest.onBeforeRequest({ urls: AD_URL_FILTERS }, (_details, callback) => {
    callback({ cancel: true });
  });
}

/**
 * Hide CMP overlays + ad slots, click Accept all, and keep stripping late nodes.
 * Safe to re-run on every did-finish-load.
 */
export const CONSENT_AND_ADS_JS = `
(() => {
  if (window.__dleHardenInstalled) return "already";
  window.__dleHardenInstalled = true;

  const HIDE_CSS = \`
    #qc-cmp2-container, #qc-cmp2-main, .qc-cmp2-container, .qc-cmp-ui-container,
    [id*="qc-cmp"], [class*="qc-cmp2"], [class*="qc-cmp-"],
    [aria-label*="Consent to Cookies" i],
    .mediavine-ad, [id*="mediavine" i], [class*="mediavine" i],
    [id^="mv-"], [class*="mv-ad"], [data-mv-ad], [data-ad-slot],
    .adsbygoogle, ins.adsbygoogle,
    iframe[src*="mediavine" i], iframe[src*="doubleclick" i],
    iframe[src*="googlesyndication" i], iframe[id*="google_ads" i],
    iframe[title*="Advertisement" i], iframe[aria-label*="Advertisement" i],
    div[id*="google_ads"], div[class*="ad-container" i],
    div[class*="ad-wrapper" i], div[class*="adunit" i],
    [data-testid*="ad" i] {
      display: none !important;
      visibility: hidden !important;
      opacity: 0 !important;
      pointer-events: none !important;
      max-height: 0 !important;
      max-width: 0 !important;
      overflow: hidden !important;
      position: fixed !important;
      left: -99999px !important;
    }
    body { overflow: auto !important; }
  \`;

  const style = document.createElement("style");
  style.setAttribute("data-dle-harden", "1");
  style.textContent = HIDE_CSS;
  (document.head || document.documentElement).appendChild(style);

  const labelRe = /^(accept all|allow all|agree|i agree|i accept|accept|got it|continue|allow cookies|accept \& continue|yes,? i agree)$/i;
  const skipRe = /^(settings|manage|customize|reject|deny|refuse|more options|partners)$/i;
  const textOf = (el) =>
    ((el.value || el.textContent || el.getAttribute("aria-label") || "") + "")
      .replace(/\\s+/g, " ")
      .trim();

  const clickAccept = () => {
    const selectors = [
      'button[mode="primary"]',
      '#qc-cmp2-ui button[mode="primary"]',
      ".qc-cmp2-summary-buttons button",
      "#onetrust-accept-btn-handler",
      "#accept-recommended-btn-handler",
      'button[aria-label="Accept all"]',
      'button[aria-label="Accept All"]',
      '[data-testid="accept-all"]',
      ".sp_choice_type_11",
      "button.sp_choice_type_11",
    ];
    for (const sel of selectors) {
      try {
        const el = document.querySelector(sel);
        if (!el) continue;
        const t = textOf(el);
        if (t && skipRe.test(t)) continue;
        el.click();
        return "sel:" + sel + (t ? ":" + t : "");
      } catch (e) {}
    }
    const nodes = Array.from(
      document.querySelectorAll(
        'button, [role="button"], a, input[type="button"], input[type="submit"]'
      )
    );
    for (const el of nodes) {
      const t = textOf(el);
      if (!t || skipRe.test(t)) continue;
      if (labelRe.test(t)) {
        el.click();
        return "text:" + t;
      }
    }
    return null;
  };

  const scrubAds = () => {
    const kill = document.querySelectorAll(
      'iframe[src*="mediavine" i], iframe[src*="doubleclick" i], iframe[src*="googlesyndication" i], [id^="mv-"], [data-mv-ad], .adsbygoogle'
    );
    kill.forEach((n) => {
      try { n.remove(); } catch (e) {}
    });
  };

  let hit = clickAccept();
  scrubAds();
  let tries = 0;
  const timer = setInterval(() => {
    tries += 1;
    if (!hit) hit = clickAccept();
    scrubAds();
    if (tries > 40) clearInterval(timer);
  }, 500);

  const mo = new MutationObserver(() => {
    scrubAds();
    if (!hit) hit = clickAccept();
  });
  mo.observe(document.documentElement, { childList: true, subtree: true });

  return hit || "watching";
})()
`;

/**
 * Oddling's Share hands the report PNG to a share sheet, then the image
 * clipboard, then a file download, and only writes text when all three fail.
 * Make those three unavailable so the text path runs and the share hook sees it.
 */
const ODDLING_PATCH_JS = `
(() => {
  if (window.__dleOddlingPatch) return "already";
  window.__dleOddlingPatch = true;
  const hide = (obj, key) => {
    try { Object.defineProperty(obj, key, { value: undefined, configurable: true }); } catch (e) {}
  };
  hide(Navigator.prototype, "share");
  hide(Navigator.prototype, "canShare");
  try {
    navigator.clipboard.write = () =>
      Promise.reject(new DOMException("blocked", "NotAllowedError"));
  } catch (e) {}
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (this.hasAttribute("download") && /^blob:/.test(this.href)) {
      throw new Error("download blocked");
    }
    return click.call(this);
  };
  return "patched";
})()
`;

/**
 * Farflung: drop the ad leaderboard and the room it reserves (the ad boxes
 * are empty because ad hosts are blocked), and answer the one-time
 * "Keep your results?" prompt with "keep" so the run and streak persist.
 */
const FARFLUNG_PATCH_JS = `
(() => {
  if (window.__dleFarflungPatch) return "already";
  window.__dleFarflungPatch = true;
  const css = document.createElement("style");
  css.textContent = ".ad-box, aside[class*='ad-'] { display: none !important; }";
  (document.head || document.documentElement).appendChild(css);

  const root = document.documentElement;
  const adClasses = ["has-ads", "has-ad-banner", "has-ad-leaderboard", "has-ad-rails"];
  const strip = () => {
    if (adClasses.some((c) => root.classList.contains(c))) root.classList.remove(...adClasses);
  };
  strip();
  new MutationObserver(strip).observe(root, { attributes: true, attributeFilter: ["class"] });

  setInterval(() => {
    const dlg = document.querySelector('[role="dialog"].camp-keep-ask');
    if (!dlg) return;
    const box = dlg.querySelector('input[type="checkbox"]');
    if (box && !box.checked) box.click();
    const btn = dlg.querySelector(".ff-panel-foot button");
    if (btn && box && box.checked) btn.click();
  }, 500);
  return "patched";
})()
`;

/** Per-game page patches, run on every navigation after the share hook. */
export const GAME_PAGE_PATCHES: Record<string, string> = {
  oddling: ODDLING_PATCH_JS,
  farflung: FARFLUNG_PATCH_JS,
};
