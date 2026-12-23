/**
 * The route cache: a FIFO cache whose eviction is O(1), with admission that
 * stops filling it while its hit ratio is low. It keeps exactly the policy it
 * replaced, so it never changes what matches — only what a hit costs. The
 * route lookup on a miss is `routeTree.ts`.
 */

/** Lookups per admission window (see {@link FifoCache}). */
export const ADMISSION_WINDOW = 4096;

/**
 * The hit ratio under which a window turns full admission off. A path
 * cache that hits less than this costs more to fill than it saves.
 */
export const ADMISSION_MIN_HIT_RATIO = 0.25;

/** While admission is off, one new key in this many is still stored. */
export const ADMISSION_SAMPLE = 64;

/** Bits in the second-chance filter (see {@link FifoCacheOptions.secondChance}): 1 Mbit, 128 KiB. */
const SECOND_CHANCE_BITS = 1 << 20;

/**
 * Keys the second-chance filter records before it starts afresh, so it keeps
 * answering for recent keys with few false positives (about 0.4% at this
 * fill, with two probes).
 */
const SECOND_CHANCE_RESET = 1 << 15;

/** FNV-1a over a string's UTF-16 code units: a 32-bit hash in int32 arithmetic. */
function hashKey(key: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    hash = Math.imul(hash ^ key.charCodeAt(i), 0x01000193);
  }
  return hash;
}

/**
 * A bounded map with first-in-first-out eviction in O(1).
 *
 * `Map` alone evicts its oldest entry with `map.delete(map.keys().next().value)`,
 * which is O(entries deleted so far) in both JavaScriptCore and V8: an
 * insertion-ordered `Map` keeps deleted slots until it rehashes, and
 * `keys().next()` walks past them — ~18 µs per insert at 50,000 entries. This
 * keeps the same policy (exact FIFO, at most `max` entries) but names the
 * oldest key from a ring buffer, so eviction is one `Map.delete`.
 *
 * It has no per-key `delete`: the router never removes a single entry, and
 * one would leave a stale ring slot behind. {@link clear} drops everything.
 *
 * With `admission`, it stops paying for entries nobody reads again: it
 * counts lookups ({@link get}) and hits over windows of
 * {@link ADMISSION_WINDOW}, and while the last window's hit ratio is under
 * {@link ADMISSION_MIN_HIT_RATIO}, {@link set} stores only one new key in
 * {@link ADMISSION_SAMPLE} — enough for a working set that returns to raise
 * the ratio and turn full admission back on. Counters only, no per-key state:
 * a "seen before" set costs a lookup on every miss, which is what admission
 * is there to save. What is cached never changes a result, only its cost.
 */
export class FifoCache<V> {
  /** Whether {@link set} is throttled by the hit ratio (see the class). */
  readonly #admission: boolean;
  /** The most estimated bytes held; `Infinity` without `maxBytes`. */
  readonly #maxBytes: number;
  /** The largest estimated size one entry may have to be stored. */
  readonly #maxEntryBytes: number;
  /** An entry's estimated bytes, from its key; `undefined` without `maxBytes`. */
  readonly #sizeOf: ((key: string) => number) | undefined;
  /** Lookups in the current window. */
  #lookups = 0;
  /** Hits in the current window. */
  #hits = 0;
  /** Whether new keys are all stored: the last window's ratio was high enough. */
  #admitting = true;
  /** New keys offered while not admitting; every {@link ADMISSION_SAMPLE}th is stored. */
  #offered = 0;
  /** The entries. */
  #map = new Map<string, V>();
  /**
   * Keys in insertion order, from the oldest at {@link #head}. It grows to
   * `max` and is then reused as a ring — so an unused cache costs nothing. An
   * evicted key's slot is emptied at once, so the ring never keeps a key
   * alive.
   */
  #ring: string[] = [];
  /** The slot of the oldest key. */
  #head = 0;
  /** The estimated bytes of every entry held (`maxBytes` only). */
  #bytes = 0;
  /** Whether new keys need a second sighting once half the bytes are used. */
  readonly #secondChance: boolean;
  /** The keys seen once while that applies, as bits; made on first use. */
  #seen: Int32Array | undefined = undefined;
  /** Keys recorded in {@link #seen} since it was last cleared. */
  #seenCount = 0;

  constructor(
    /** The most entries held; a positive integer. */
    private readonly max: number,
    /** Options; see {@link FifoCacheOptions}. */
    options?: FifoCacheOptions,
  ) {
    this.#admission = options?.admission === true;
    this.#secondChance = options?.secondChance === true;
    const maxBytes = options?.maxBytes;
    if (maxBytes !== undefined && options?.sizeOf !== undefined) {
      this.#maxBytes = maxBytes;
      this.#maxEntryBytes = options.maxEntryBytes ?? maxBytes;
      this.#sizeOf = options.sizeOf;
    } else {
      this.#maxBytes = Infinity;
      this.#maxEntryBytes = Infinity;
      this.#sizeOf = undefined;
    }
  }

  /**
   * Whether new keys are all being stored: always without `admission`; with
   * it, while the last window's hit ratio was at least
   * {@link ADMISSION_MIN_HIT_RATIO}.
   */
  get admitting(): boolean {
    return this.#admitting;
  }

  /** The number of entries held. */
  get size(): number {
    return this.#map.size;
  }

  /** The estimated bytes of the entries held; `0` without `maxBytes`. */
  get bytes(): number {
    return this.#bytes;
  }

  /** The entry for `key`, or `undefined`. Counted as a lookup for admission. */
  get(key: string): V | undefined {
    const value = this.#map.get(key);
    if (this.#admission) {
      if (value !== undefined) {
        this.#hits++;
      }
      if (++this.#lookups === ADMISSION_WINDOW) {
        this.#admitting =
          this.#hits >= ADMISSION_WINDOW * ADMISSION_MIN_HIT_RATIO;
        this.#lookups = 0;
        this.#hits = 0;
      }
    }
    return value;
  }

  /**
   * Stores an entry, evicting the oldest while the count or the bytes would
   * pass their bound. An entry estimated over `maxEntryBytes` is not stored.
   * Replacing an existing key keeps its place in the eviction order, as
   * `Map#set` keeps its position.
   */
  set(key: string, value: V): this {
    const map = this.#map;
    if (map.has(key)) {
      map.set(key, value);
      return this;
    }
    if (this.admits()) {
      this.add(key, value);
    }
    return this;
  }

  /**
   * Whether a new key offered now would be considered for storage: always
   * while admitting; otherwise one offer in {@link ADMISSION_SAMPLE}, which
   * this call counts. A caller that knows its key is absent asks this before
   * building the value, then stores it with {@link add}.
   */
  admits(): boolean {
    return this.#admitting || this.#offered++ % ADMISSION_SAMPLE === 0;
  }

  /**
   * Stores an entry whose key is not held (the caller's lookup just missed),
   * after {@link admits} said yes: {@link set} without its lookup or its
   * admission count. The byte budget still applies.
   */
  add(key: string, value: V): this {
    const map = this.#map;
    const sizeOf = this.#sizeOf;
    if (sizeOf !== undefined) {
      const cost = sizeOf(key);
      if (cost > this.#maxEntryBytes) {
        return this;
      }
      if (
        this.#secondChance &&
        this.#bytes * 2 >= this.#maxBytes &&
        !this.#seenBefore(key)
      ) {
        return this;
      }
      while (this.#bytes + cost > this.#maxBytes && map.size > 0) {
        this.#evictOldest();
      }
      this.#bytes += cost;
    }
    const ring = this.#ring;
    if (map.size === this.max) {
      this.#evictOldest();
    }
    if (ring.length < this.max) {
      // Still growing: the live keys are `ring[head..]`, so the next goes last.
      ring.push(key);
    } else {
      const slot = this.#head + map.size;
      ring[slot < this.max ? slot : slot - this.max] = key;
    }
    map.set(key, value);
    return this;
  }

  /**
   * Whether `key` was offered before, since the filter last started afresh;
   * records it if not. A Bloom filter of two probes: a false "seen" only
   * stores a key one sighting early.
   */
  #seenBefore(key: string): boolean {
    let seen = this.#seen;
    if (seen === undefined || this.#seenCount >= SECOND_CHANCE_RESET) {
      if (seen === undefined) {
        seen = this.#seen = new Int32Array(SECOND_CHANCE_BITS >>> 5);
      } else {
        seen.fill(0);
      }
      this.#seenCount = 0;
    }
    const hash = hashKey(key);
    const first = hash & (SECOND_CHANCE_BITS - 1);
    const second =
      Math.imul(hash ^ (hash >>> 15), 0x2c1b3c6d) & (SECOND_CHANCE_BITS - 1);
    const firstBit = 1 << (first & 31);
    const secondBit = 1 << (second & 31);
    if (
      (seen[first >>> 5] & firstBit) !== 0 &&
      (seen[second >>> 5] & secondBit) !== 0
    ) {
      return true;
    }
    seen[first >>> 5] |= firstBit;
    seen[second >>> 5] |= secondBit;
    this.#seenCount++;
    return false;
  }

  /** Drops the oldest entry and empties its slot. */
  #evictOldest(): void {
    const ring = this.#ring;
    const head = this.#head;
    const key = ring[head];
    this.#map.delete(key);
    if (this.#sizeOf !== undefined) {
      this.#bytes -= this.#sizeOf(key);
    }
    ring[head] = "";
    this.#head = head + 1 === this.max ? 0 : head + 1;
  }

  /** Removes every entry, and starts admission afresh. */
  clear(): void {
    this.#map.clear();
    this.#ring = [];
    this.#head = 0;
    this.#bytes = 0;
    this.#seen = undefined;
    this.#seenCount = 0;
    this.#lookups = 0;
    this.#hits = 0;
    this.#admitting = true;
    this.#offered = 0;
  }
}

/** Options for {@link FifoCache}. */
export interface FifoCacheOptions {
  /**
   * Throttle insertions while the hit ratio is low (see {@link FifoCache}).
   * Default `false`: every key is stored.
   */
  admission?: boolean;
  /**
   * The most bytes the entries may hold, as {@link sizeOf} estimates them;
   * the oldest are evicted to stay under it. Needs `sizeOf`. Default: no
   * bound but the count.
   */
  maxBytes?: number;
  /**
   * The largest estimate one entry may have to be stored at all. Default
   * `maxBytes`.
   */
  maxEntryBytes?: number;
  /** An entry's estimated bytes, from its key. Needs `maxBytes`. */
  sizeOf?: (key: string) => number;
  /**
   * Once the entries hold half of `maxBytes`, store a new key only the second
   * time it is offered, so keys offered once (a fresh id per request) stop
   * displacing the ones that come back. Needs `maxBytes`. Default `false`.
   */
  secondChance?: boolean;
}
