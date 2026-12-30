/**
 * The event emitter behind `cache.on`. Listeners are synchronous
 * and isolated: a throwing listener is logged and never breaks the operation
 * that emitted.
 */
import type { Logger } from "@bunnery/common";
import type { CacheEvent, CacheEventMap } from "./types";

/** The emitter one cache (and its namespace views) shares. */
export class CacheEvents {
  /** Each event's listeners, typed by the event (read through `Object.hasOwn`, so no event name finds an inherited member). */
  readonly #listeners: {
    [E in CacheEvent]?: Set<(payload: CacheEventMap[E]) => void>;
  } = {};

  readonly #logger: Logger;

  constructor(/** Where a throwing listener is reported. */ logger: Logger) {
    this.#logger = logger;
  }

  /** Registers `listener` for `event`; answers an unsubscribe function. */
  on<E extends CacheEvent>(
    event: E,
    listener: (payload: CacheEventMap[E]) => void,
  ): () => void {
    const listeners: { [K in E]?: Set<(payload: CacheEventMap[K]) => void> } =
      this.#listeners;
    let set = Object.hasOwn(listeners, event) ? listeners[event] : undefined;
    if (set === undefined) {
      set = new Set();
      listeners[event] = set;
    }
    set.add(listener);
    return () => {
      set.delete(listener);
    };
  }

  /** Delivers `payload` to `event`'s listeners, synchronously, each isolated from the others' throws. */
  emit<E extends CacheEvent>(event: E, payload: CacheEventMap[E]): void {
    const listeners: { [K in E]?: Set<(payload: CacheEventMap[K]) => void> } =
      this.#listeners;
    const set = Object.hasOwn(listeners, event) ? listeners[event] : undefined;
    if (set === undefined) {
      return;
    }
    for (const listener of set) {
      try {
        listener(payload);
      } catch (error) {
        this.#logger.warn(`a cache "${event}" listener threw`, { error });
      }
    }
  }
}
