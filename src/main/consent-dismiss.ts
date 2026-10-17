/**
 * Auto-dismiss cookie / GDPR consent overlays so daily games are playable
 * without manual CMP clicks (Magnitudle Mediavine / Quantcast Choice, etc.).
 */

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

export type FrameRunner = {
  executeJavaScript: (code: string, userGesture?: boolean) => Promise<unknown>;
};

/** Try main document + same-process frames (CMP often lives in an iframe). */
export async function tryDismissConsent(
  frames: FrameRunner[]
): Promise<string | null> {
  for (const frame of frames) {
    try {
      const result = await frame.executeJavaScript(CONSENT_CLICK_JS, true);
      if (typeof result === "string" && result) return result;
    } catch {
      // cross-origin or destroyed frame
    }
  }
  return null;
}
