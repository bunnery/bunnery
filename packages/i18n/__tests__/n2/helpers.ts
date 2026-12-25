/**
 * Shared pieces of the sources and machine translation tests: a catalogue,
 * a recording translator, a warning collector and a way to wait for an
 * instance's next change.
 */
import type { I18n, TranslateRequest } from "../../lib/index";
import { spyOn } from "bun:test";
import { defineMessages } from "../../lib/index";

export const SHOP = defineMessages("shop", {
  hello: "Hello",
  items: "{count, plural, one {# item} other {# items}}",
  greet: "Hello, {name}",
  bye: "Goodbye",
  terms: "Read the <link>terms</link>",
});

/** A translator recording each call and batch, answering `"<lang>: <English>"`, or what `answer` gives. */
export function recorder(
  answer: (request: TranslateRequest) => string | Promise<string> = (r) =>
    `${r.lang}: ${r.enValue}`,
) {
  const calls: TranslateRequest[] = [];
  const batches: number[] = [];
  let active = 0;
  let peak = 0;
  const one = async (request: TranslateRequest): Promise<string> => {
    calls.push(request);
    active++;
    peak = Math.max(peak, active);
    try {
      return await answer(request);
    } finally {
      active--;
    }
  };
  return {
    calls,
    batches,
    get peak() {
      return peak;
    },
    single: { name: "recorder", translate: one },
    many: {
      name: "recorder",
      translate: one,
      translateMany: async (requests: readonly TranslateRequest[]) => {
        batches.push(requests.length);
        return Promise.all(requests.map(one));
      },
    },
  };
}

/** Collects `console.warn` while `run` runs; restores it after. */
export async function warnings<T>(
  run: (seen: string[]) => Promise<T>,
): Promise<{ result: T; seen: string[] }> {
  const seen: string[] = [];
  const spy = spyOn(console, "warn").mockImplementation((message: unknown) => {
    seen.push(String(message));
  });
  try {
    return { result: await run(seen), seen };
  } finally {
    spy.mockRestore();
  }
}

/** Resolves with the next locale `i18n` announces a change of. */
export function nextChange(i18n: I18n): Promise<string> {
  return new Promise((resolve) => {
    const stop = i18n.subscribe((locale) => {
      stop();
      resolve(locale);
    });
  });
}

/** Resolves after `ms`. */
export const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));
