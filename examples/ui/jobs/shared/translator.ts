import type { MachineTranslator, TranslateRequest } from "@bunnery/i18n";

/**
 * A machine translator that makes no request and counts what it is sent,
 * for the examples that show what a UI asks a translator for:
 *
 * ```ts
 * const counting = countingTranslator();
 * const i18n = createI18n({ locales: ["en", "de"], translate: counting.translator });
 * counting.calls;       // requests made to the "service"
 * counting.characters;  // characters of English sent: what a service bills
 * ```
 *
 * Each translation is the English with `"[<lang>] "` before it, so every
 * argument, plural and tag of the English is kept and the translation
 * passes the checks a machine translation goes through.
 */
export function countingTranslator(): {
  /** The translator, for `createI18n({ translate })`. */
  readonly translator: MachineTranslator;
  /** How many requests the translator answered (one per batch). */
  readonly calls: number;
  /** How many messages it was sent in all. */
  readonly messages: number;
  /** How many characters of English it was sent in all. */
  readonly characters: number;
  /** Every message key it was sent, in order. */
  readonly keys: readonly string[];
} {
  const keys: string[] = [];
  let calls = 0;
  let characters = 0;
  /** Counts one message and answers its translation. */
  const one = (request: TranslateRequest): string => {
    keys.push(request.message);
    characters += request.enValue.length;
    return `[${request.lang}] ${request.enValue}`;
  };
  const translator: MachineTranslator = {
    name: "counting",
    translate: (request) => {
      calls += 1;
      return Promise.resolve(one(request));
    },
    translateMany: (requests) => {
      calls += 1;
      return Promise.resolve(requests.map(one));
    },
  };
  return {
    translator,
    get calls() {
      return calls;
    },
    get messages() {
      return keys.length;
    },
    get characters() {
      return characters;
    },
    keys,
  };
}

/** Resolves once `count()` has not changed for `quietMs`: a translator's batches have stopped coming. */
export async function settled(
  count: () => number,
  quietMs = 300,
  timeoutMs = 30_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let last = -1;
  while (Date.now() < deadline) {
    const now = count();
    if (now === last) return;
    last = now;
    await Bun.sleep(quietMs);
  }
  throw new Error(`still translating after ${timeoutMs} ms`);
}
