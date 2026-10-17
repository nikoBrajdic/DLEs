/**
 * Auto-dismiss cookie / GDPR consent overlays so daily games are playable
 * without manual CMP clicks (Magnitudle Mediavine / Quantcast Choice, etc.).
 *
 * Main-frame harden (hide + observe + Accept) lives in game-page-harden.ts;
 * this module still clicks Accept inside CMP iframes.
 */
import { CONSENT_AND_ADS_JS } from "./game-page-harden";

const CONSENT_CLICK_JS = `
(() => {
  const labelRe = /^(accept all|allow all|agree|i agree|i accept|accept|got it|continue|allow cookies|accept \\& continue|yes,? i agree)$/i;
  const skipRe = /^(settings|manage|customize|reject|deny|refuse|more options|partners)/i;
  const textOf = (el) =>
    ((el.value || el.textContent || el.getAttribute("aria-label") || "") + "")
      .replace(/\\s+/g, " ")
      .trim();

  const selectors = [
    'button[mode="primary"]',
    "#qc-cmp2-ui button[mode=\\"primary\\"]",
    ".qc-cmp2-summary-buttons button",
    "#onetrust-accept-btn-handler",
    "#accept-recommended-btn-handler",
    "button[aria-label=\\"Accept all\\"]",
    "button[aria-label=\\"Accept All\\"]",
    "[data-testid=\\"accept-all\\"]",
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
})()
`;

type FrameRunner = {
  executeJavaScript: (code: string, userGesture?: boolean) => Promise<unknown>;
};

/** Main document harden + Accept clicks in same-process frames. */
export async function tryDismissConsent(
  frames: FrameRunner[]
): Promise<string | null> {
  let hit: string | null = null;
  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i];
    const code = i === 0 ? CONSENT_AND_ADS_JS : CONSENT_CLICK_JS;
    try {
      const result = await frame.executeJavaScript(code, true);
      if (typeof result === "string" && result && result !== "already") {
        hit = result;
      }
    } catch {
      // cross-origin or destroyed frame
    }
  }
  return hit;
}
