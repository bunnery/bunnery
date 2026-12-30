/**
 * Operators' display names for `POST /operators/lookup`: the caller's from
 * `authenticate`, everyone else's from the host's `operatorNames`, asked
 * once per lookup for the ids the cache does not hold, and kept for its
 * `ttl`. Names are display only: nothing here is stored or audited.
 */
import type { Logger } from "@bunnery/common";
import type { Operator, ResolvedSecurityApiOptions } from "./options";
import { isRecord } from "../policy/unchecked";

/** The longest name answered; a longer one is cut. */
const MAX_NAME_LENGTH = 200;

/** A cached answer: a name, or `null` for none, until `expires`. */
interface CachedName {
  /** The name, or `null`. */
  readonly name: string | null;
  /** When it goes stale, epoch ms. */
  readonly expires: number;
}

/** One operator, named. */
export interface NamedOperator {
  /** The operator's id. */
  readonly id: string;
  /** Their display name, or `null`. */
  readonly name: string | null;
}

/** A name the host returned, made safe to show: trimmed, cut, and `null` when empty or not a string. */
function cleanName<TValue>(value: TValue): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim();
  if (name === "") return null;
  return name.length > MAX_NAME_LENGTH ? name.slice(0, MAX_NAME_LENGTH) : name;
}

/** The names of operators, cached; see the module's comment. */
export class OperatorNames {
  /** The host's lookup and its cache's settings, or `undefined`. */
  readonly #settings: ResolvedSecurityApiOptions["operatorNames"];
  /** The clock. */
  readonly #now: () => number;
  /** Where a failing lookup is logged. */
  readonly #logger: Logger;
  /** The cache, oldest first (a hit is moved to the end). */
  readonly #cache = new Map<string, CachedName>();
  /** The ids a lookup is asking about now, each to its answer. */
  readonly #pending = new Map<string, Promise<string | null>>();

  /**
   * @param options The API's options: `operatorNames` and the clock.
   * @param logger Where a failing lookup is logged.
   */
  constructor(options: ResolvedSecurityApiOptions, logger: Logger) {
    this.#settings = options.operatorNames;
    this.#now = options.now;
    this.#logger = logger;
  }

  /** Whether the host gave a lookup: names beyond the caller's. */
  get configured(): boolean {
    return this.#settings !== undefined;
  }

  /** Each distinct id of `ids`, in order, with its name; `caller` is named by `authenticate`. */
  async lookup(
    ids: readonly string[],
    caller: Operator,
  ): Promise<NamedOperator[]> {
    const distinct = [...new Set(ids)];
    const settings = this.#settings;
    const names = new Map<string, string | null>();
    const missing: string[] = [];
    const waits: Promise<void>[] = [];
    const now = this.#now();
    for (const id of distinct) {
      if (id === caller.id) {
        names.set(id, cleanName(caller.name));
        continue;
      }
      if (settings === undefined) {
        names.set(id, null);
        continue;
      }
      const cached = this.#cache.get(id);
      if (cached !== undefined && cached.expires > now) {
        // Moved to the end: the cache drops the least recently used.
        this.#cache.delete(id);
        this.#cache.set(id, cached);
        names.set(id, cached.name);
        continue;
      }
      const pending = this.#pending.get(id);
      if (pending === undefined) missing.push(id);
      else
        waits.push(
          pending.then((name) => {
            names.set(id, name);
          }),
        );
    }
    if (settings !== undefined && missing.length > 0) {
      const asked = this.#ask(settings, missing);
      for (const id of missing) {
        const one = asked.then((found) => found.get(id) ?? null);
        this.#pending.set(id, one);
        waits.push(
          one.then((name) => {
            names.set(id, name);
          }),
        );
      }
      void asked.finally(() => {
        for (const id of missing) this.#pending.delete(id);
      });
    }
    await Promise.all(waits);
    return distinct.map((id) => ({ id, name: names.get(id) ?? null }));
  }

  /** One call of the host's lookup for `ids`, cached; a failure is logged and answers no names, uncached. */
  async #ask(
    settings: NonNullable<ResolvedSecurityApiOptions["operatorNames"]>,
    ids: readonly string[],
  ): Promise<ReadonlyMap<string, string | null>> {
    const found = new Map<string, string | null>();
    let answer: Readonly<Record<string, string>>;
    try {
      answer = await settings.lookup(ids);
    } catch (error) {
      this.#logger.warn("operatorNames failed: operators are shown by id", {
        error: error instanceof Error ? error : new Error(String(error)),
        ids: ids.length,
      });
      return found;
    }
    // A host written in JavaScript may answer anything.
    const record = isRecord(answer) ? answer : {};
    const expires = this.#now() + settings.ttlMs;
    for (const id of ids) {
      const name = Object.hasOwn(record, id) ? cleanName(record[id]) : null;
      found.set(id, name);
      this.#cache.delete(id);
      this.#cache.set(id, { name, expires });
    }
    for (const oldest of this.#cache.keys()) {
      if (this.#cache.size <= settings.max) break;
      this.#cache.delete(oldest);
    }
    return found;
  }
}
