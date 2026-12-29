/**
 * The limits toward a paid translator: requests in flight, requests a
 * minute, characters a day, retries with backoff, a timeout per request and
 * a circuit that stops calling a failing service for a while. One limiter
 * per instance, made when it is; nothing runs at load. Browser-safe.
 */
import type { TranslatorOptions } from "./core/formatter";
import { readError } from "./core/read";

/** Limits on the calls made to `translate`. Every field is optional. */
export interface I18nLimits {
  /** Requests in flight to the translator at once. Default: 4. */
  concurrency?: number;
  /** The most messages in one batch sent to a translator's `translateMany`. Default: 50. */
  batchSize?: number;
  /** The most characters of English in one batch, whichever of the two limits comes first. Default: 10,000. */
  batchCharacters?: number;
  /** Requests a minute, when the service's plan has a quota. Default: none. */
  perMinute?: number;
  /**
   * A spending cap, in characters of English sent a day (UTC): past it,
   * nothing more is sent until the next day and the text falls back, with
   * one warning. Default: none.
   */
  charactersPerDay?: number;
  /**
   * How many times a failed request is tried again, after an exponential
   * backoff with jitter, or after the `retryAfterMs` the translator's error
   * carries (a 429's `Retry-After`). Once a request has spent them, the
   * circuit opens: no call for `cooldownMs`. Default: 3.
   */
  retries?: number;
  /** One request's limit, in milliseconds: past it the request is aborted and counted as a failure. Default: 10,000. */
  timeoutMs?: number;
  /** How long the circuit stays open, and how long a translation that failed or was refused waits before it is asked again, in milliseconds. Default: 60,000. */
  cooldownMs?: number;
  /** How long keys a page meets without a translation are collected before they are sent, in milliseconds. Default: 50. */
  collectMs?: number;
}

/** The limits with their defaults. */
export interface ResolvedLimits {
  /** See {@link I18nLimits.concurrency}. */
  readonly concurrency: number;
  /** See {@link I18nLimits.batchSize}. */
  readonly batchSize: number;
  /** See {@link I18nLimits.batchCharacters}. */
  readonly batchCharacters: number;
  /** See {@link I18nLimits.perMinute}; `Infinity` for none. */
  readonly perMinute: number;
  /** See {@link I18nLimits.charactersPerDay}; `Infinity` for none. */
  readonly charactersPerDay: number;
  /** See {@link I18nLimits.retries}. */
  readonly retries: number;
  /** See {@link I18nLimits.timeoutMs}. */
  readonly timeoutMs: number;
  /** See {@link I18nLimits.cooldownMs}. */
  readonly cooldownMs: number;
  /** See {@link I18nLimits.collectMs}. */
  readonly collectMs: number;
}

/** Checks `limits` and fills in the defaults. @throws A `TypeError` naming the field. */
export function resolveLimits<TLimits>(
  limits: TLimits,
  fn: string,
): ResolvedLimits {
  if (limits !== undefined && (typeof limits !== "object" || limits === null)) {
    throw new TypeError(`${fn}: limits must be an object`);
  }
  const given: object =
    typeof limits === "object" && limits !== null ? limits : {};
  /** One limit's value, checked, or its default. */
  const readLimit = (
    value: unknown,
    name: keyof I18nLimits,
    fallback: number,
    minimum: number,
    whole: boolean,
  ): number => {
    if (value === undefined) return fallback;
    if (
      typeof value !== "number" ||
      !(value >= minimum) ||
      (whole && !Number.isInteger(value)) ||
      !Number.isFinite(value)
    ) {
      throw new TypeError(
        `${fn}: limits.${name} must be ${whole ? "an integer" : "a number"} of at least ${minimum}`,
      );
    }
    return value;
  };
  const read = (
    name: keyof I18nLimits,
    fallback: number,
    minimum: number,
    whole: boolean,
  ): number =>
    readLimit(Reflect.get(given, name), name, fallback, minimum, whole);
  return {
    concurrency: read("concurrency", 4, 1, true),
    batchSize: read("batchSize", 50, 1, true),
    batchCharacters: read("batchCharacters", 10_000, 1, true),
    perMinute: read("perMinute", Infinity, 1, true),
    charactersPerDay: read("charactersPerDay", Infinity, 1, true),
    retries: read("retries", 3, 0, true),
    timeoutMs: read("timeoutMs", 10_000, 1, false),
    cooldownMs: read("cooldownMs", 60_000, 0, false),
    collectMs: read("collectMs", 50, 0, false),
  };
}

/** `value` when it is a number. */
function readNumber(value: unknown): number | undefined {
  return typeof value === "number" ? value : undefined;
}

/** The fields of {@link I18nLimits}. */
const LIMIT_NAMES: readonly (keyof I18nLimits)[] = [
  "concurrency",
  "batchSize",
  "batchCharacters",
  "perMinute",
  "charactersPerDay",
  "retries",
  "timeoutMs",
  "cooldownMs",
  "collectMs",
];

/**
 * `limits` read as {@link I18nLimits}: checked as {@link resolveLimits}
 * checks them, the fields given kept, without their defaults.
 *
 * @throws A `TypeError` naming the field.
 */
export function readLimits(
  limits: unknown,
  fn: string,
): I18nLimits | undefined {
  resolveLimits(limits, fn);
  if (typeof limits !== "object" || limits === null) return undefined;
  const out: I18nLimits = {};
  for (const name of LIMIT_NAMES) {
    const value = readNumber(Reflect.get(limits, name));
    if (value !== undefined) out[name] = value;
  }
  return out;
}

/** Thrown when a call is not made: the circuit is open, the day's characters are spent, or the instance closed. */
export class Skipped extends Error {
  /** Why. */
  override readonly name = "Skipped";
}

/** The `retryAfterMs` an error carries, when it is a finite number of at least 0. */
function readRetryAfter(error: unknown): number | undefined {
  if (
    typeof error !== "object" ||
    error === null ||
    !("retryAfterMs" in error)
  ) {
    return undefined;
  }
  const value = error.retryAfterMs;
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : undefined;
}

/** Whether an error says another try would fail the same way: `retryable: false`. */
function isFinal(error: unknown): error is { readonly retryable: false } {
  return (
    typeof error === "object" &&
    error !== null &&
    "retryable" in error &&
    error.retryable === false
  );
}

/** The first backoff, in milliseconds; each retry doubles it, with jitter, up to {@link MAX_BACKOFF}. */
const FIRST_BACKOFF = 250;

/** The longest wait between two tries, in milliseconds. */
const MAX_BACKOFF = 30_000;

/** A minute, in milliseconds. */
const MINUTE = 60_000;

/** A day, in milliseconds. */
const DAY = 86_400_000;

/** Resolves after `ms`, or rejects when `signal` aborts. */
function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(readError(signal.reason));
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(readError(signal.reason));
    };
    timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/** `promise`, or a rejection as soon as `signal` aborts, for a translator that does not listen to it. */
function raceAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(readError(signal.reason));
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => reject(readError(signal.reason));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(readError(error));
      },
    );
  });
}

/** A failed try, as the limiter reads it. */
interface Failure {
  /** What the try threw, as an `Error` (anything else wrapped, the original its `cause`). */
  readonly error: Error;
  /** The `retryAfterMs` it carried. */
  readonly retryAfter: number | undefined;
  /** Whether it carried `retryable: false`. */
  readonly final: boolean;
}

/** The limiter (see the module's description). */
export interface Limiter {
  /** The limits it applies. */
  readonly limits: ResolvedLimits;
  /**
   * Runs `attempt` under the limits, sending `characters` of English: waits
   * for a free slot and the minute's quota, retries a failure, and opens the
   * circuit once a request has spent its retries.
   *
   * @throws {@link Skipped} when no call is made; the last failure once the
   * retries are spent; `signal`'s reason when it aborts.
   */
  call: <T>(
    characters: number,
    signal: AbortSignal,
    attempt: (signal: AbortSignal) => Promise<T>,
  ) => Promise<T>;
}

/** Makes a {@link Limiter}; `warn` is told once per failing streak and once per spent day. */
export function createLimiter(
  limits: ResolvedLimits,
  warn: NonNullable<TranslatorOptions["warn"]>,
  fn: string,
): Limiter {
  let active = 0;
  const waiting: (() => void)[] = [];
  const starts: number[] = [];
  let day = -1;
  let spent = 0;
  let dayWarned = false;
  let failures = 0;
  let openUntil = 0;

  const acquire = async (signal: AbortSignal): Promise<void> => {
    while (active >= limits.concurrency) {
      await new Promise<void>((resolve, reject) => {
        const listening: { onAbort?: () => void } = {};
        const wake = (): void => {
          signal.removeEventListener("abort", listening.onAbort!);
          resolve();
        };
        const onAbort = (): void => {
          const at = waiting.indexOf(wake);
          if (at !== -1) waiting.splice(at, 1);
          reject(readError(signal.reason));
        };
        listening.onAbort = onAbort;
        if (signal.aborted) {
          reject(readError(signal.reason));
          return;
        }
        waiting.push(wake);
        signal.addEventListener("abort", onAbort, { once: true });
      });
    }
    active++;
  };
  const release = (): void => {
    active--;
    waiting.shift()?.();
  };

  /** Waits until the minute's quota has room, then counts this request. */
  const quota = async (signal: AbortSignal): Promise<void> => {
    if (limits.perMinute === Infinity) return;
    for (;;) {
      const now = Date.now();
      while (starts.length > 0 && starts[0]! <= now - MINUTE) starts.shift();
      if (starts.length < limits.perMinute) {
        starts.push(now);
        return;
      }
      await wait(starts[0]! + MINUTE - now, signal);
    }
  };

  /** Counts `characters` against today's cap. @throws {@link Skipped} past it. */
  const spend = (characters: number): void => {
    if (limits.charactersPerDay === Infinity) return;
    const today = Math.floor(Date.now() / DAY);
    if (today !== day) {
      day = today;
      spent = 0;
      dayWarned = false;
    }
    if (spent + characters > limits.charactersPerDay) {
      if (!dayWarned) {
        dayWarned = true;
        warn(
          `${fn}: today's ${limits.charactersPerDay} characters for the translator are spent; nothing more is sent until tomorrow (UTC), and the text falls back meanwhile`,
          { charactersPerDay: limits.charactersPerDay },
        );
      }
      throw new Skipped("the day's characters are spent");
    }
    spent += characters;
  };

  const call = async <T>(
    characters: number,
    signal: AbortSignal,
    attempt: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> => {
    for (let tried = 0; ; tried++) {
      if (signal.aborted) throw readError(signal.reason);
      if (Date.now() < openUntil) {
        throw new Skipped("the translator's circuit is open");
      }
      await acquire(signal);
      let failure: Failure;
      try {
        await quota(signal);
        spend(characters);
        const bounded = AbortSignal.any([
          signal,
          AbortSignal.timeout(limits.timeoutMs),
        ]);
        const result = await raceAbort(attempt(bounded), bounded);
        failures = 0;
        return result;
      } catch (caught) {
        if (caught instanceof Skipped || signal.aborted) throw caught;
        // What the thrown value says is read before it is made an `Error`.
        failure = {
          error: readError(caught),
          retryAfter: readRetryAfter(caught),
          final: isFinal(caught),
        };
      } finally {
        release();
      }
      const { error } = failure;
      failures++;
      if (tried >= limits.retries || failure.final) {
        if (Date.now() >= openUntil) {
          openUntil = Date.now() + limits.cooldownMs;
          warn(
            `${fn}: the translator failed ${failures} times in a row; no call for ${limits.cooldownMs} ms, and the text falls back meanwhile`,
            { error, cooldownMs: limits.cooldownMs },
          );
        }
        throw error;
      }
      const backoff = Math.min(
        MAX_BACKOFF,
        FIRST_BACKOFF * 2 ** tried * (0.5 + Math.random() / 2),
      );
      await wait(failure.retryAfter ?? backoff, signal);
    }
  };

  return { limits, call };
}
