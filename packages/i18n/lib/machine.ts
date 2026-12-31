/**
 * Machine translation for an instance: the translator's types, the queue of
 * keys met without a translation (collected, deduplicated by locale and
 * English, batched and sent under the limits), the bulk translation of a
 * stream of English, the checks every translation passes before it is used
 * or cached, and the cache itself (memory, and the app's store when it
 * gives one), keyed by a hash of the English. Made by `createI18n`; nothing
 * runs at load. Browser-safe.
 */
import type { EnglishStream } from "./stream";
import type { Limiter } from "./limits";
import type { MessagePart } from "./core/parse";
import type { TranslatorOptions } from "./core/formatter";
import { pluralProblems } from "./core/check";
import { shapeProblem } from "./core/formatter";
import { parseMessage } from "./core/parse";
import { readError, readErrorMessage } from "./core/read";
import { Skipped } from "./limits";
import { readEnglish } from "./stream";
import { unrefTimer } from "./timers";

/** One message to translate, as a translator receives it. */
export interface TranslateRequest {
  /** The language to translate into, a BCP 47 tag (`"fr"`, `"pt-BR"`). */
  readonly lang: string;
  /** The message's key (`"checkout.items"`). */
  readonly message: string;
  /** Its English, in ICU MessageFormat: arguments (`{count}`), plurals and tags must come back as they are. */
  readonly enValue: string;
  /** What a translator should know about it (what `{count}` counts), when the English has a note. */
  readonly note?: string;
  /** Aborted when the request times out or the instance closes. */
  readonly signal: AbortSignal;
}

/**
 * A machine translator: a function from one message to its translation, or
 * an adapter object with a `name`, a `translate` for one message and,
 * optionally, a `translateMany` that takes a batch and returns the texts in
 * the same order. A failure it throws is retried; an error carrying
 * `retryAfterMs` (a number) waits that long before the next try. An error
 * carrying `retryable: false` (a refusal another try would meet again, such
 * as a wrong key) is not: it fails at once and opens the circuit for
 * `cooldownMs`, as a request that has spent its retries does.
 */
export type MachineTranslator =
  | ((request: TranslateRequest) => Promise<string>)
  | {
      /** The service's name, recorded with each translation it makes. Default: `"translate"`. */
      readonly name?: string;
      /** Translates one message. */
      readonly translate: (request: TranslateRequest) => Promise<string>;
      /** Translates a batch, answering one text per request, in order. Default: `translate` once per message, with the limits' `concurrency`. */
      readonly translateMany?: (
        requests: readonly TranslateRequest[],
      ) => Promise<readonly string[]>;
    };

/** Where a machine translation came from, as {@link I18n.provenance} reads it. */
export interface MachineProvenance {
  /** The translation. */
  readonly value: string;
  /** Always `"machine"`. */
  readonly source: "machine";
  /** The translator's name. */
  readonly translator: string;
  /** When it was made, in milliseconds since the epoch. */
  readonly at: number;
}

/**
 * Anything with `get` and `set`: where translations and loaded messages
 * persist across restarts and are shared between instances. A
 * `@bunnery/cache` cache is one.
 *
 * `TGet` and `TSet` are what its `get` and `set` resolve with, taken from
 * the store an instance is given (a cache's `get` resolves with what it
 * holds, its `set` with a boolean; another's `set` with nothing, or the
 * store). What `get` gives is checked before it is used; what `set` gives
 * is not read. Unnamed, as in a bare `I18nStore`, they are any value, so
 * every store fits.
 */
// eslint-disable-next-line no-restricted-syntax -- the defaults of a bare `I18nStore`: any store's results, which the instance reads through a checking reader (get) or not at all (set); an instance takes them from the store it is given
export interface I18nStore<TGet = unknown, TSet = unknown> {
  /** The value at `key`, or `undefined` (or `null`) when there is none. */
  get: (key: string) => Promise<TGet>;
  /**
   * Keeps `value` at `key` for `options.ttl` milliseconds. `value` is a
   * plain record of JSON data (a machine translation and its provenance), so
   * a store that keeps JSON keeps it whole.
   */
  set: (
    key: string,
    value: object,
    options?: { ttl?: number | null },
  ) => Promise<TSet>;
}

/**
 * A machine translation's record as a store gave it back, its members
 * checked (its text is checked against its English where it is used), or
 * `undefined` for anything else.
 */
function readProvenance(value: unknown): MachineProvenance | undefined {
  if (
    typeof value !== "object" ||
    value === null ||
    !("source" in value) ||
    value.source !== "machine" ||
    !("translator" in value) ||
    typeof value.translator !== "string" ||
    !("at" in value) ||
    typeof value.at !== "number" ||
    !("value" in value) ||
    typeof value.value !== "string"
  ) {
    return undefined;
  }
  return {
    value: value.value,
    source: "machine",
    translator: value.translator,
    at: value.at,
  };
}

/**
 * Whether `value` is a translator: a function, or an object with a
 * `translate` function. Their signatures cannot be checked at run time; a
 * translation is checked when it arrives.
 */
export function isTranslator(value: unknown): value is MachineTranslator {
  return (
    typeof value === "function" ||
    (typeof value === "object" &&
      value !== null &&
      !Array.isArray(value) &&
      "translate" in value &&
      typeof value.translate === "function")
  );
}

/** One message waiting for its translation. */
interface Wanted {
  /** The full key. */
  readonly key: string;
  /** Its English. */
  readonly english: string;
  /** Its note. */
  readonly note: string | undefined;
}

/**
 * Why a translation cannot be used for `english` in `locale`, or
 * `undefined` when it can: it is a non-empty string, it parses, it uses no
 * argument or tag the English does not have, and a plural the English
 * varies has every category the locale uses. Caches no parse, so checking
 * a million messages holds none of them.
 */
export function arrivalProblem<TTranslation>(
  locale: string,
  english: string,
  translation: TTranslation,
): string | undefined {
  if (typeof translation !== "string" || translation.trim() === "") {
    return "it is not a non-empty string";
  }
  let theirs: readonly MessagePart[];
  try {
    theirs = parseMessage(translation);
  } catch (error) {
    return readErrorMessage(error);
  }
  const ours = parseMessage(english);
  return shapeProblem(ours, theirs) ?? pluralProblems(ours, theirs, locale)[0];
}

/** The most machine translations kept in memory per locale, beyond those a page shows: the store keeps the rest. */
const MAX_RECORDS = 10_000;

/** The first 16 hex digits of the SHA-256 of `text`. */
async function hashOf(text: string): Promise<string> {
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)),
  );
  let hex = "";
  for (let at = 0; at < 8; at++) {
    hex += digest[at]!.toString(16).padStart(2, "0");
  }
  return hex;
}

/** What the machine needs from its instance. */
export interface MachineOptions {
  /** The app's translator. */
  readonly translator: MachineTranslator;
  /** The limits. */
  readonly limiter: Limiter;
  /** The app's store, if any. */
  readonly store: I18nStore | undefined;
  /** How long a translation is kept, in milliseconds. */
  readonly machineTtl: number;
  /** Aborted when the instance closes. */
  readonly signal: AbortSignal;
  /** Where warnings go. */
  readonly warn: NonNullable<TranslatorOptions["warn"]>;
  /** Told when translations of `locale` arrived. */
  readonly arrived: (locale: string) => void;
  /** Who the warnings are from. */
  readonly fn: string;
}

/** An instance's machine translation (see the module's description). */
export interface Machine {
  /** The translations of `locale` the queue has made, by key: a layer of its formatter. */
  readonly layer: (locale: string) => Readonly<Record<string, string>>;
  /** Asks for `key` in `locale`, unless it is translated, waiting or cooling down; resolves once it is settled. */
  readonly request: (
    locale: string,
    key: string,
    english: string,
    note?: string,
  ) => Promise<void>;
  /** Translates `english` into `lang` in batches, under the limits, skipping keys `skip` says to; resolves with the translations made or found. */
  readonly bulk: (
    english: EnglishStream,
    lang: string,
    skip: (key: string) => boolean,
    signal: AbortSignal,
  ) => Promise<Record<string, string>>;
  /** The machine translation `key` shows in `locale`, if any. */
  readonly provenance: (
    locale: string,
    key: string,
  ) => MachineProvenance | undefined;
}

/** Makes the {@link Machine} of an instance. */
export function createMachine(options: MachineOptions): Machine {
  const { translator, limiter, store, machineTtl, signal, warn, fn } = options;
  const { limits } = limiter;
  const name =
    typeof translator === "function"
      ? translator.name || "translate"
      : (translator.name ?? "translate");
  const one =
    typeof translator === "function" ? translator : translator.translate;
  const many =
    typeof translator === "function" ? undefined : translator.translateMany;

  /** Each locale's layer: key → translation. */
  const layers = new Map<string, Record<string, string>>();
  /**
   * Each locale's records, by the hash of their English: shared by every key
   * with that English. Two generations a locale, each of at most
   * {@link MAX_RECORDS}: when the newer fills, the older is dropped.
   */
  const records = new Map<
    string,
    {
      now: Map<string, MachineProvenance>;
      before: Map<string, MachineProvenance>;
    }
  >();
  /** The record each key shows, by locale. */
  const shown = new Map<string, Map<string, MachineProvenance>>();
  /** What is waiting or in flight, by locale and English. */
  const inFlight = new Map<string, Promise<void>>();
  /** When each refused or failed English may be asked again, by locale and English. */
  const coolingUntil = new Map<string, number>();
  /** Problems already told, by locale and key. */
  const told = new Set<string>();
  /** Each catalogue English's hash, computed once (the bulk helper's are not kept). */
  const hashes = new Map<string, Promise<string>>();
  /** Each locale's queue, sent after `collectMs`. */
  const queues = new Map<
    string,
    { wanted: Map<string, Wanted[]>; settle: (() => void)[] }
  >();

  const shownOf = (locale: string): Map<string, MachineProvenance> => {
    let found = shown.get(locale);
    if (found === undefined) {
      found = new Map();
      shown.set(locale, found);
    }
    return found;
  };
  const layerOf = (locale: string): Record<string, string> => {
    let layer = layers.get(locale);
    if (layer === undefined) {
      layer = {};
      layers.set(locale, layer);
    }
    return layer;
  };
  const generationsOf = (locale: string) => {
    let found = records.get(locale);
    if (found === undefined) {
      found = { now: new Map(), before: new Map() };
      records.set(locale, found);
    }
    return found;
  };
  const recordOf = (
    locale: string,
    digest: string,
  ): MachineProvenance | undefined => {
    const found = records.get(locale);
    return found?.now.get(digest) ?? found?.before.get(digest);
  };
  const hash = (english: string): Promise<string> => {
    let found = hashes.get(english);
    if (found === undefined) {
      found = hashOf(english);
      hashes.set(english, found);
    }
    return found;
  };
  const storeKey = (locale: string, digest: string): string =>
    `i18n:mt:${locale}:${digest}`;

  /** Tells a refused translation, once per locale and key. */
  const refuse = (locale: string, key: string, problem: string): void => {
    const id = `${locale}\u0000${key}`;
    if (told.has(id)) return;
    told.add(id);
    warn(
      `${fn}: the machine translation of ${key} into ${locale} is not used: ${problem}`,
      { locale, key },
    );
  };

  /** The record the store keeps for `english` in `locale`, when it is usable. */
  const fromStore = async (
    locale: string,
    want: Wanted,
    digest: string,
  ): Promise<MachineProvenance | undefined> => {
    if (store === undefined) return undefined;
    let record: MachineProvenance | undefined;
    try {
      record = readProvenance(await store.get(storeKey(locale, digest)));
    } catch {
      return undefined;
    }
    return record === undefined ||
      arrivalProblem(locale, want.english, record.value) !== undefined
      ? undefined
      : record;
  };

  /** Keeps a usable translation in memory and in the store. */
  const keep = async (
    locale: string,
    digest: string,
    record: MachineProvenance,
    persist: boolean,
  ): Promise<void> => {
    const kept = generationsOf(locale);
    if (kept.now.size >= MAX_RECORDS) {
      kept.before = kept.now;
      kept.now = new Map();
    }
    kept.now.set(digest, record);
    if (persist && store !== undefined) {
      try {
        await store.set(storeKey(locale, digest), record, { ttl: machineTtl });
      } catch (error) {
        warn(`${fn}: the store refused a translation into ${locale}`, {
          locale,
          error,
        });
      }
    }
  };

  /**
   * Translates `batch` into `locale`: what the store has is taken from it,
   * the rest is sent in one `translateMany`, or one `translate` each. Each
   * answer is checked; one that passes is kept, one that does not cools down.
   * Resolves with each entry's translation, or `undefined`.
   */
  const translateBatch = async (
    locale: string,
    batch: readonly Wanted[],
    callSignal: AbortSignal,
    hashing: (english: string) => Promise<string>,
  ): Promise<(MachineProvenance | undefined)[]> => {
    const digests = await Promise.all(
      batch.map((want) => hashing(want.english)),
    );
    const out: (MachineProvenance | undefined)[] = Array.from({
      length: batch.length,
    });
    const missing: number[] = [];
    await Promise.all(
      batch.map(async (want, at) => {
        const known = recordOf(locale, digests[at]!);
        const record = known ?? (await fromStore(locale, want, digests[at]!));
        if (record === undefined) {
          missing.push(at);
          return;
        }
        if (known === undefined)
          await keep(locale, digests[at]!, record, false);
        out[at] = record;
      }),
    );
    if (missing.length === 0) return out;
    missing.sort((a, b) => a - b);
    const requestOf = (at: number, requestSignal: AbortSignal) => {
      const want = batch[at]!;
      return {
        lang: locale,
        message: want.key,
        enValue: want.english,
        ...(want.note === undefined ? {} : { note: want.note }),
        signal: requestSignal,
      };
    };
    const accept = async <TValue>(at: number, value: TValue): Promise<void> => {
      const want = batch[at]!;
      const problem = arrivalProblem(locale, want.english, value);
      if (problem !== undefined || typeof value !== "string") {
        // `arrivalProblem` refuses anything but a non-empty string.
        refuse(locale, want.key, problem ?? "it is not a non-empty string");
        coolingUntil.set(
          `${locale}\u0000${want.english}`,
          Date.now() + limits.cooldownMs,
        );
        return;
      }
      const record: MachineProvenance = {
        value,
        source: "machine",
        translator: name,
        at: Date.now(),
      };
      await keep(locale, digests[at]!, record, true);
      out[at] = record;
    };
    const cool = (ats: readonly number[]): void => {
      const until = Date.now() + limits.cooldownMs;
      for (const at of ats) {
        coolingUntil.set(`${locale}\u0000${batch[at]!.english}`, until);
      }
    };
    const characters = (ats: readonly number[]): number =>
      ats.reduce((sum, at) => sum + batch[at]!.english.length, 0);
    if (many !== undefined) {
      try {
        const answers = await limiter.call(
          characters(missing),
          callSignal,
          (requestSignal) =>
            many(missing.map((at) => requestOf(at, requestSignal))),
        );
        if (!Array.isArray(answers) || answers.length !== missing.length) {
          const got = Array.isArray(answers)
            ? `${answers.length} texts`
            : "not an array";
          for (const at of missing) {
            refuse(
              locale,
              batch[at]!.key,
              `translateMany answered ${got} for ${missing.length} messages`,
            );
          }
          cool(missing);
          return out;
        }
        await Promise.all(
          missing.map((at, index) => accept(at, answers[index])),
        );
      } catch (error) {
        if (callSignal.aborted && !(error instanceof Skipped)) throw error;
        cool(missing);
      }
      return out;
    }
    await Promise.all(
      missing.map(async (at) => {
        try {
          const answer = await limiter.call(
            batch[at]!.english.length,
            callSignal,
            (requestSignal) => one(requestOf(at, requestSignal)),
          );
          await accept(at, answer);
        } catch (error) {
          if (callSignal.aborted && !(error instanceof Skipped)) throw error;
          cool([at]);
        }
      }),
    );
    return out;
  };

  /** Cuts `entries` into batches by count and characters, whichever limit comes first. */
  const batches = (entries: readonly Wanted[]): Wanted[][] => {
    const out: Wanted[][] = [];
    let current: Wanted[] = [];
    let size = 0;
    for (const entry of entries) {
      if (
        current.length > 0 &&
        (current.length >= limits.batchSize ||
          size + entry.english.length > limits.batchCharacters)
      ) {
        out.push(current);
        current = [];
        size = 0;
      }
      current.push(entry);
      size += entry.english.length;
    }
    if (current.length > 0) out.push(current);
    return out;
  };

  /** Sends what `locale`'s queue collected. */
  const flush = async (locale: string): Promise<void> => {
    const queue = queues.get(locale);
    if (queue === undefined) return;
    queues.delete(locale);
    // One request per English, whatever the number of keys sharing it.
    const firsts = [...queue.wanted.values()].map((wants) => wants[0]!);
    let changed = false;
    try {
      await Promise.all(
        batches(firsts).map(async (batch) => {
          const answers = await translateBatch(locale, batch, signal, hash);
          const layer = layerOf(locale);
          const byKey = shownOf(locale);
          for (const [at, answer] of answers.entries()) {
            if (answer === undefined) continue;
            for (const want of queue.wanted.get(batch[at]!.english)!) {
              layer[want.key] = answer.value;
              byKey.set(want.key, answer);
              changed = true;
            }
          }
        }),
      );
    } catch {
      // The instance closed: what was waiting falls back.
    } finally {
      for (const english of queue.wanted.keys()) {
        inFlight.delete(`${locale}\u0000${english}`);
      }
      for (const settle of queue.settle) settle();
      if (changed && !signal.aborted) options.arrived(locale);
    }
  };

  const request = (
    locale: string,
    key: string,
    english: string,
    note?: string,
  ): Promise<void> => {
    if (signal.aborted) return Promise.resolve();
    const layer = layers.get(locale);
    if (layer !== undefined && layer[key] !== undefined) {
      return Promise.resolve();
    }
    const id = `${locale}\u0000${english}`;
    const cooling = coolingUntil.get(id);
    if (cooling !== undefined) {
      if (Date.now() < cooling) return Promise.resolve();
      coolingUntil.delete(id);
    }
    let queue = queues.get(locale);
    const pending = inFlight.get(id);
    if (pending !== undefined) {
      // The same English is on its way: this key takes its answer too.
      const wants = queue?.wanted.get(english);
      if (wants !== undefined && !wants.some((want) => want.key === key)) {
        wants.push({ key, english, note });
      }
      return pending;
    }
    if (queue === undefined) {
      queue = { wanted: new Map(), settle: [] };
      queues.set(locale, queue);
      const timer = setTimeout(() => void flush(locale), limits.collectMs);
      unrefTimer(timer);
    }
    queue.wanted.set(english, [{ key, english, note }]);
    const settled = new Promise<void>((resolve) => queue.settle.push(resolve));
    inFlight.set(id, settled);
    return settled;
  };

  const bulk = async (
    english: EnglishStream,
    lang: string,
    skip: (key: string) => boolean,
    callSignal: AbortSignal,
  ): Promise<Record<string, string>> => {
    const out: Record<string, string> = {};
    const running = new Set<Promise<void>>();
    let failure: Error | undefined;
    const send = (batch: Wanted[]): void => {
      const job = translateBatch(lang, batch, callSignal, hashOf).then(
        (answers) => {
          for (const [at, answer] of answers.entries()) {
            if (answer !== undefined) out[batch[at]!.key] = answer.value;
          }
        },
        (error: unknown) => {
          failure ??= readError(error);
        },
      );
      const tracked = job.finally(() => running.delete(tracked));
      running.add(tracked);
    };
    let current: Wanted[] = [];
    let size = 0;
    for await (const entry of readEnglish(english)) {
      if (callSignal.aborted) break;
      if (skip(entry.key)) continue;
      if (
        current.length > 0 &&
        (current.length >= limits.batchSize ||
          size + entry.message.length > limits.batchCharacters)
      ) {
        send(current);
        current = [];
        size = 0;
        // At most `concurrency` batches of English are held at once.
        while (running.size >= limits.concurrency) await Promise.race(running);
      }
      current.push({
        key: entry.key,
        english: entry.message,
        note: entry.note,
      });
      size += entry.message.length;
    }
    if (current.length > 0) send(current);
    await Promise.all(running);
    if (callSignal.aborted) throw readError(callSignal.reason);
    if (failure !== undefined) throw failure;
    return out;
  };

  const provenance = (
    locale: string,
    key: string,
  ): MachineProvenance | undefined => shown.get(locale)?.get(key);

  return {
    layer: layerOf,
    request,
    bulk,
    provenance,
  };
}
