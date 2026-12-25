/**
 * Step-up (the user's decision, PR-U1): an action the API answers
 * `401 step_up_required` opens the host's `stepUpUrl` in a popup and is
 * retried **once** when the host's page signals it is done:
 *
 * ```js
 * window.opener.postMessage({ type: "bun-security:step-up", ok: true }, "<the UI's origin>");
 * window.close();
 * ```
 *
 * The message is accepted only from the step-up page's origin.
 *
 * While the popup is open, and when it was blocked, closed before the page
 * signalled, or signalled `ok: false`, the app's `StepUpNotice` says so in
 * plain words and offers to open the window again (from the click, so a
 * popup blocker lets it through) or to cancel. A cancelled step-up retries
 * nothing: the action fails with a {@link notConfirmed} error, which names
 * no URL. With no notice mounted (a step-up driven outside the app), a
 * popup that ends without `ok` fails at once, as before.
 */
import { ApiError, isApiError } from "./api/errors";
import { getText } from "../kit/i18n";
import { STEP_UP_NOTICE_TEXT } from "./components/stepUpNoticeText";

/** The message the host's step-up page posts to the opener. */
export const STEP_UP_MESSAGE_TYPE = "bun-security:step-up";

/** The popup's window name: opening it again reuses (and reloads) it. */
const POPUP_NAME = "bun-security-step-up";

/** The popup's window features. */
const POPUP_FEATURES = "popup,width=480,height=640";

/** The popup handle step-up needs: a real `Window`, or a test's fake. */
export interface StepUpPopup {
  /** Whether the popup has closed. */
  readonly closed: boolean;
  /** Closes the popup (a cancelled step-up closes it); optional for fakes. */
  readonly close?: () => void;
}

/** The window calls step-up needs (tests pass a fake). */
export interface StepUpWindow {
  /** Opens the popup. */
  readonly open: (
    url: string,
    target: string,
    features: string,
  ) => StepUpPopup | null;
  /** Listens for the page's message. */
  readonly addEventListener: (
    type: "message",
    listener: (event: MessageEvent) => void,
  ) => void;
  /** Stops listening. */
  readonly removeEventListener: (
    type: "message",
    listener: (event: MessageEvent) => void,
  ) => void;
  /** Where relative URLs resolve. */
  readonly location: { readonly href: string };
}

/**
 * How one opening of the step-up page ended: `ok` (the page signalled
 * `ok: true`), `blocked` (the browser refused to open the popup), `closed`
 * (it closed without signalling) or `refused` (it signalled `ok: false`).
 */
export type StepUpReason = "ok" | "blocked" | "closed" | "refused";

/**
 * What the notice shows: `waiting` while the popup is open, or how the last
 * opening ended when it was not `ok`.
 */
export type StepUpPhase = "waiting" | Exclude<StepUpReason, "ok">;

/** A step-up in progress, as the notice shows it. */
export interface StepUpPrompt {
  /** Where the step-up stands. */
  readonly phase: StepUpPhase;
  /** Opens the step-up page again; call it from a click, which a popup blocker lets through. */
  readonly open: () => void;
  /** Gives up: the popup closes and the action fails with {@link notConfirmed}. */
  readonly cancel: () => void;
}

/** How often a popup is checked for having closed, ms. */
const CLOSED_POLL_MS = 250;

/** The step-up the notice shows, or `null`. */
let current: StepUpPrompt | null = null;

/** The notices watching {@link current}. */
const watchers = new Set<() => void>();

/** Sets the prompt and tells the notices. */
function publish(prompt: StepUpPrompt | null): void {
  current = prompt;
  for (const watcher of [...watchers]) watcher();
}

/** The current step-up prompt, for `useSyncExternalStore`. */
export function stepUpPrompt(): StepUpPrompt | null {
  return current;
}

/**
 * Watches the step-up prompt; returns the unsubscribe. A watcher is what
 * lets a step-up whose popup ended without `ok` wait for the user.
 */
export function watchStepUp(watcher: () => void): () => void {
  watchers.add(watcher);
  return () => {
    watchers.delete(watcher);
  };
}

/** Opens the step-up page; `null` when the browser blocked it. */
function openPopup(url: URL, win: StepUpWindow): StepUpPopup | null {
  return win.open(url.href, POPUP_NAME, POPUP_FEATURES);
}

/**
 * Watches an open popup until it signals or closes, calling `done` once;
 * returns a stop that ends the watch without calling it.
 */
function watchPopup(
  popup: StepUpPopup,
  url: URL,
  win: StepUpWindow,
  done: (reason: StepUpReason) => void,
): () => void {
  let timer: ReturnType<typeof setInterval> | undefined;
  function stop() {
    win.removeEventListener("message", onMessage);
    clearInterval(timer);
  }
  function onMessage(event: MessageEvent) {
    const data = event.data as { type?: unknown; ok?: unknown } | null;
    if (event.origin !== url.origin || data?.type !== STEP_UP_MESSAGE_TYPE)
      return;
    stop();
    done(data.ok === true ? "ok" : "refused");
  }
  timer = setInterval(() => {
    if (!popup.closed) return;
    stop();
    done("closed");
  }, CLOSED_POLL_MS);
  win.addEventListener("message", onMessage);
  return stop;
}

/** Opens the step-up page once and resolves how that opening ended. */
export function awaitStepUp(
  stepUpUrl: string,
  win: StepUpWindow = window,
): Promise<StepUpReason> {
  const url = new URL(stepUpUrl, win.location.href);
  const popup = openPopup(url, win);
  if (popup === null) return Promise.resolve("blocked");
  return new Promise((resolve) => {
    watchPopup(popup, url, win, resolve);
  });
}

/**
 * Steps up through the notice: resolves `true` once the page signals `ok`,
 * `false` when the user cancels or, with no notice watching, as soon as an
 * opening ends without `ok`.
 */
function confirmStepUp(stepUpUrl: string, win: StepUpWindow): Promise<boolean> {
  const url = new URL(stepUpUrl, win.location.href);
  return new Promise((resolve) => {
    let popup: StepUpPopup | null = null;
    let stopWatch = () => {};
    let done = false;
    const finish = (confirmed: boolean) => {
      if (done) return;
      done = true;
      stopWatch();
      publish(null);
      resolve(confirmed);
    };
    const show = (phase: StepUpPhase) => {
      if (phase !== "waiting" && watchers.size === 0) {
        finish(false);
        return;
      }
      publish({ phase, open, cancel });
    };
    const ended = (reason: StepUpReason) => {
      if (reason === "ok") finish(true);
      else show(reason);
    };
    function open() {
      if (done) return;
      stopWatch();
      stopWatch = () => {};
      popup = openPopup(url, win);
      if (popup === null) {
        ended("blocked");
        return;
      }
      stopWatch = watchPopup(popup, url, win, ended);
      show("waiting");
    }
    function cancel() {
      if (done) return;
      if (popup !== null && !popup.closed) popup.close?.();
      finish(false);
    }
    open();
  });
}

/** The step-up running now, which a concurrent one for the same URL joins. */
let running: {
  readonly url: string;
  readonly confirmed: Promise<boolean>;
} | null = null;

/** Steps up once for any number of concurrent callers of the same URL. */
async function sharedStepUp(
  stepUpUrl: string,
  win: StepUpWindow,
): Promise<boolean> {
  for (
    let other = running;
    other !== null && other.url !== stepUpUrl;
    other = running
  ) {
    await other.confirmed;
  }
  if (running !== null) return running.confirmed;
  const confirmed = confirmStepUp(stepUpUrl, win);
  const entry = { url: stepUpUrl, confirmed };
  running = entry;
  try {
    return await confirmed;
  } finally {
    if (running === entry) running = null;
  }
}

/**
 * The error a step-up that did not go through fails its action with: the
 * original problem's status and code, in words, and no URL (a
 * `step_up_required` error's context names the step-up page, which the
 * screens' problem banners would print). `retried`: the page signalled `ok`
 * but the API still asked for a step-up.
 */
export function notConfirmed(error: ApiError, retried: boolean): ApiError {
  const t = getText(STEP_UP_NOTICE_TEXT);
  return new ApiError({
    status: error.status,
    code: error.code,
    title: t("notConfirmed"),
    detail: retried ? t("notConfirmedRetried") : t("notConfirmedDetail"),
  });
}

/** Runs `action`; on `step_up_required`, steps up and runs it once more. */
export async function withStepUp<T>(
  action: () => Promise<T>,
  win: StepUpWindow = window,
): Promise<T> {
  try {
    return await action();
  } catch (error) {
    if (!isApiError(error) || error.stepUpUrl === undefined) throw error;
    if (!(await sharedStepUp(error.stepUpUrl, win)))
      throw notConfirmed(error, false);
    try {
      return await action();
    } catch (again) {
      if (isApiError(again) && again.stepUpUrl !== undefined)
        throw notConfirmed(again, true);
      throw again;
    }
  }
}
