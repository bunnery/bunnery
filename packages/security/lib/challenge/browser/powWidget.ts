/**
 * The proof of work's widget: no script and nothing drawn. It solves the
 * challenge in a `Worker` made when it is drawn, so the page stays
 * responsive, with the same search {@link solvePow} runs; where no Worker
 * can be made (a page whose CSP has no `worker-src blob:`, an old
 * browser), it solves on the page's own thread instead.
 */
import type { JsonValue } from "@bunnery/contract";
import type { CaptchaProblemProvider } from "./captchaProblem";
import { hostedGlobal } from "./dom";
import type { CaptchaLoader, CaptchaWidget } from "./loader";
import {
  DEFAULT_POW_MAX_NUMBER,
  isPowData,
  NOT_POW_DATA,
  POW_BATCH,
  powAnswer,
  powBatch,
  solvePow,
} from "./pow";
import type { PowChallengeData } from "./pow";

/** What the widget asks its `Worker` to search. */
interface PowSearch {
  /** The challenge's salt. */
  readonly salt: string;
  /** The digest to find. */
  readonly challenge: string;
  /** The largest number to try. */
  readonly last: number;
  /** How many numbers each batch tries. */
  readonly batch: number;
}

/** The members of a `Worker` the widget uses. */
interface PowWorker {
  /** The search's result: the number, or `-1`. */
  onmessage: ((event: { readonly data: JsonValue }) => void) | null;
  /** The worker could not run (blocked by the page's CSP, a script error). */
  onerror: ((event: { preventDefault?: () => void }) => void) | null;
  /** Starts the search. */
  postMessage: (message: PowSearch) => void;
  /** Stops it. */
  terminate: () => void;
}

/** The message a challenge no number solves rejects with. */
const NO_NUMBER = "no number solves this proof of work";

/** The worker's source: the shared search, and a loop over its batches. */
function workerSource(): string {
  return `const search = ${powBatch.toString()};
self.onmessage = async (event) => {
  const { salt, challenge, last, batch } = event.data;
  for (let start = 0; start <= last; start += batch) {
    const found = await search(salt, challenge, start, Math.min(last, start + batch - 1));
    if (found !== -1) return self.postMessage(found);
  }
  self.postMessage(-1);
};`;
}

/** One search for `data`'s answer, and how to stop it. */
interface PowRun {
  /** The answer, once found. */
  readonly answer: Promise<string>;
  /** Stops the search; the answer rejects if it was not found. */
  readonly stop: () => void;
}

/** Searches for `data`'s answer in a Worker, or on this thread where none can be made. */
function solveOffThread(data: PowChallengeData): PowRun {
  const controller = new AbortController();
  let worker: PowWorker | undefined;
  let url: string | undefined;
  let fail: (error: Error) => void = () => {};
  const close = (): void => {
    worker?.terminate();
    worker = undefined;
    if (url !== undefined) URL.revokeObjectURL(url);
    url = undefined;
  };
  const answer = new Promise<string>((resolve, reject) => {
    fail = reject;
    const here = (): void => {
      close();
      solvePow(data, { signal: controller.signal }).then(
        (found) =>
          found === undefined ? reject(new Error(NO_NUMBER)) : resolve(found),
        reject,
      );
    };
    const Made = hostedGlobal<new (url: string) => PowWorker>("Worker");
    if (typeof Made !== "function" || typeof URL.createObjectURL !== "function")
      return here();
    try {
      url = URL.createObjectURL(
        new Blob([workerSource()], { type: "text/javascript" }),
      );
      worker = new Made(url);
    } catch {
      return here();
    }
    worker.onmessage = (event) => {
      close();
      const found = event.data;
      if (typeof found === "number" && found >= 0)
        resolve(powAnswer(data, found));
      else reject(new Error(NO_NUMBER));
    };
    worker.onerror = (event) => {
      event.preventDefault?.();
      here();
    };
    worker.postMessage({
      salt: data.salt,
      challenge: data.challenge,
      last: Math.min(data.maxnumber, DEFAULT_POW_MAX_NUMBER),
      batch: POW_BATCH,
    });
  });
  answer.catch(() => {});
  return {
    answer,
    stop: () => {
      controller.abort(new Error("the proof of work was stopped"));
      close();
      fail(new Error("the proof of work was stopped"));
    },
  };
}

/**
 * The built-in proof of work (`powChallenge()`, `altcha()`): draws a
 * descriptor whose data is its challenge. It starts solving when drawn,
 * so the answer is often ready by the time the form is sent; nothing
 * appears in the element.
 */
export const powLoader: CaptchaLoader = {
  id: "pow",
  accepts: (descriptor: CaptchaProblemProvider) => isPowData(descriptor.data),
  script: undefined,
  ready: () => true,
  render: (_element, descriptor) => {
    const { data } = descriptor;
    if (!isPowData(data)) {
      throw new TypeError(`renderCaptcha(): ${NOT_POW_DATA}`);
    }
    let run = solveOffThread(data);
    let removed = false;
    const widget: CaptchaWidget = {
      token: () =>
        removed
          ? Promise.reject(new Error("the proof of work was removed"))
          : run.answer,
      reset: () => {
        if (removed) return;
        run.stop();
        run = solveOffThread(data);
      },
      remove: () => {
        removed = true;
        run.stop();
      },
    };
    return widget;
  },
};
