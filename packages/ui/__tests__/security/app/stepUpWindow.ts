/**
 * A fake window for step-up tests: records `open`, delivers the step-up
 * page's messages, and closes the popup on demand. No DOM.
 */
import type { StepUpWindow } from "../../../app/security/stepUp";
import { STEP_UP_MESSAGE_TYPE } from "../../../app/security/stepUp";

/** The step-up page's origin. */
export const ORIGIN = "https://admin.example.com";

/** A fake window: records `open`, delivers messages, closes the popup on demand. */
export function fakeWindow(options: { blocked?: boolean } = {}) {
  const listeners = new Set<(event: MessageEvent) => void>();
  const state = { blocked: options.blocked === true, closes: 0 };
  let popup = { closed: false };
  const opened: string[] = [];
  const win: StepUpWindow = {
    location: { href: `${ORIGIN}/security/` },
    open: (url) => {
      opened.push(url);
      if (state.blocked) return null;
      // A named window opened again is the same window, reloaded.
      if (popup.closed) popup = { closed: false };
      const handle = popup;
      return {
        get closed() {
          return handle.closed;
        },
        close: () => {
          state.closes++;
          handle.closed = true;
        },
      };
    },
    addEventListener: (_type, listener) => listeners.add(listener),
    removeEventListener: (_type, listener) => listeners.delete(listener),
  };
  const post = (origin: string, data: unknown) => {
    for (const listener of [...listeners])
      listener({ origin, data } as MessageEvent);
  };
  return {
    win,
    opened,
    post,
    listeners,
    state,
    /** The user closes the popup. */
    closePopup: () => {
      popup.closed = true;
    },
    /** The page signals. */
    signal: (ok: boolean) => post(ORIGIN, { type: STEP_UP_MESSAGE_TYPE, ok }),
  };
}
