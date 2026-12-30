/**
 * A served page's machine translation on request: the keys its screens
 * format that no layer holds are collected, and about 100 ms after the
 * rendering stops, sent to its server in one `POST
 * <messagesPath>/<locale>/wanted`; what the server answers becomes a layer
 * of its own, and the provider renders again with it. A key is sent once
 * per page, whatever the answer; a page loaded again starts with what
 * arrived in its config. The provider loads this module only when the
 * page's config says its server translates on request (`onDemand`), so a
 * page without it does not carry it. Nothing runs at load.
 */
import type {
  MessageLayer,
  Translator,
} from "../../../lib/kit/browser/i18n/translate.ts";
import { parseJson } from "@bunnery/contract";

/** How long after the last key a render reports the keys are sent, in milliseconds. */
export const WANTED_DELAY_MS = 100;

/** The most keys one request names: what the server takes. */
const MAX_KEYS_PER_REQUEST = 500;

/** The value of the CSRF header, as the UIs' API clients send it. */
const CSRF_VALUE = "1";

/** What {@link createWanted} needs. */
export interface WantedOptions {
  /** The page's `messagesPath` (`<basePath>/i18n`). */
  readonly path: string;
  /** The CSRF header to send, or `null` for none. */
  readonly csrfHeader: string | null;
  /** Called with a locale once translations of it arrived. */
  readonly arrived: (locale: string) => void;
}

/** A page's machine translation on request (see the module's description). */
export interface Wanted {
  /** The translations that arrived for `locale`, or `undefined` before any. */
  readonly layer: (locale: string) => MessageLayer | undefined;
  /** `translator`, noting each key it formats that none of `layers` holds. */
  readonly follow: (
    translator: Translator,
    layers: readonly MessageLayer[],
  ) => Translator;
  /** Stops: the pending timer and every request in flight. */
  readonly dispose: () => void;
}

/** Makes a page's {@link Wanted}. */
export function createWanted(options: WantedOptions): Wanted {
  const { path, csrfHeader, arrived } = options;
  /** Each locale's keys already sent or waiting, never sent twice. */
  const asked = new Map<string, Set<string>>();
  /** Each locale's keys waiting for the timer. */
  const waiting = new Map<string, string[]>();
  /** Each locale's translations that arrived. */
  const layers = new Map<string, MessageLayer>();
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const headers: Record<string, string> = {
    accept: "application/json",
    "content-type": "application/json",
  };
  if (csrfHeader !== null) headers[csrfHeader] = CSRF_VALUE;

  /** Sends one request for `keys` of `locale`, and keeps what it answers. */
  const send = async (locale: string, keys: string[]): Promise<void> => {
    try {
      const response = await globalThis.fetch(
        `${path}/${encodeURIComponent(locale)}/wanted`,
        {
          method: "POST",
          credentials: "same-origin",
          headers,
          body: JSON.stringify({ keys }),
          signal: controller.signal,
        },
      );
      if (!response.ok) return;
      const body = parseJson(await response.text());
      const messages =
        typeof body === "object" && body !== null && !Array.isArray(body)
          ? body.messages
          : undefined;
      if (
        typeof messages !== "object" ||
        messages === null ||
        Array.isArray(messages)
      ) {
        return;
      }
      const sent = new Set(keys);
      const next: Record<string, string | undefined> = {
        ...layers.get(locale),
      };
      let count = 0;
      for (const [key, value] of Object.entries(messages)) {
        if (typeof value === "string" && sent.has(key)) {
          next[key] = value;
          count += 1;
        }
      }
      if (count === 0 || controller.signal.aborted) return;
      layers.set(locale, next);
      arrived(locale);
    } catch {
      // Not translated this time: the page keeps the fallback text.
    }
  };

  const flush = (): void => {
    timer = undefined;
    for (const [locale, keys] of waiting) {
      for (let at = 0; at < keys.length; at += MAX_KEYS_PER_REQUEST) {
        void send(locale, keys.slice(at, at + MAX_KEYS_PER_REQUEST));
      }
    }
    waiting.clear();
  };

  /** Notes `key` of `locale`, to be sent once the rendering pauses. */
  const note = (locale: string, key: string): void => {
    let seen = asked.get(locale);
    if (seen === undefined) {
      seen = new Set();
      asked.set(locale, seen);
    }
    if (seen.has(key) || controller.signal.aborted) return;
    seen.add(key);
    let keys = waiting.get(locale);
    if (keys === undefined) {
      keys = [];
      waiting.set(locale, keys);
    }
    keys.push(key);
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(flush, WANTED_DELAY_MS);
  };

  const follow = (
    translator: Translator,
    held: readonly MessageLayer[],
  ): Translator => {
    const { locale } = translator;
    // English is the text itself; the server never translates it.
    if (locale.split("-")[0] === "en") return translator;
    const check = (key: string): void => {
      for (const layer of held) {
        if (layer[key] !== undefined) return;
      }
      note(locale, key);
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
        check(key);
        return translator.text(key, source, args);
      },
      rich: (key, source, args, render) => {
        check(key);
        return translator.rich(key, source, args, render);
      },
    };
  };

  return {
    layer: (locale) => layers.get(locale),
    follow,
    dispose: () => {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      waiting.clear();
      controller.abort();
    },
  };
}
