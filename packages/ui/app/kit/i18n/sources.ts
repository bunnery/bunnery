/**
 * The code a mount needs only when its host gives source functions or an
 * app's `i18n`: calling a source function, and telling the instance the
 * keys a translator formats. The provider loads it on demand, so a mount
 * without either does not carry it. Nothing runs at load.
 */
import type { MountSourceFunction } from "../../../lib/kit/browser/i18n/check.ts";
import type {
  MessageLayer,
  Translator,
} from "../../../lib/kit/browser/i18n/translate.ts";
import type { MountLanguageSource } from "./options";
import { warnOnce } from "./context";

/** What a source function's `translate()` does without an app's `i18n`. */
const NO_TRANSLATE = (): Promise<never> =>
  Promise.reject(
    new TypeError(
      "@bunnery/ui: translate() in a source function needs an app's i18n with a translator",
    ),
  );

/** How long a host's source function may take, in milliseconds. */
const SOURCE_TIMEOUT_MS = 10_000;

/** Calls a host's source function for `locale`; `{}`, with one warning, on any failure. */
export async function loadSourceMessages(
  fn: MountSourceFunction,
  locale: string,
): Promise<Readonly<Record<string, string>>> {
  try {
    const result: unknown = await fn(locale, {
      async *english() {},
      translate: NO_TRANSLATE,
      signal: AbortSignal.timeout(SOURCE_TIMEOUT_MS),
    });
    let body: unknown = result;
    if (result instanceof Response) {
      body = result.ok ? ((await result.json()) as unknown) : {};
    } else if (typeof result === "string") {
      body = JSON.parse(result) as unknown;
    }
    if (typeof body !== "object" || body === null || Array.isArray(body)) {
      return {};
    }
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(body)) {
      if (typeof value === "string") out[key] = value;
    }
    return out;
  } catch (error) {
    warnOnce(`@bunnery/ui: the host's ${locale} messages did not load`, {
      error,
    });
    return {};
  }
}

/**
 * `translator`, telling the app's `i18n` each key it formats: the key's
 * English, so what a source loads for it is kept, and, when no layer has
 * it, a request for its machine translation. Both are told in one batch
 * after the render, never during it.
 */
export function followed(
  translator: Translator,
  layers: readonly MessageLayer[],
  app: NonNullable<MountLanguageSource["i18n"]>,
): Translator {
  const seen = new Set<string>();
  let english: Map<string, string> | undefined;
  let missing: [string, string][] | undefined;
  const flush = (): void => {
    if (english !== undefined) app.internals.adopt({ english });
    for (const [key, text] of missing ?? []) {
      app.internals.ask(translator.locale, key, text);
    }
    english = undefined;
    missing = undefined;
  };
  const note = (key: string, source: string): void => {
    if (seen.has(key)) return;
    seen.add(key);
    if (english === undefined && missing === undefined) queueMicrotask(flush);
    (english ??= new Map()).set(key, source);
    if (!layers.some((layer) => layer[key] !== undefined)) {
      (missing ??= []).push([key, source]);
    }
  };
  return {
    get locale() {
      return translator.locale;
    },
    get dir() {
      return translator.dir;
    },
    get formats() {
      return translator.formats;
    },
    text: (key, source, args) => {
      note(key, source);
      return translator.text(key, source, args);
    },
    rich: (key, source, args, render) => {
      note(key, source);
      return translator.rich(key, source, args, render);
    },
  };
}
