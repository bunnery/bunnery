/**
 * The in-process single-flight behind `getOrSet`: the first
 * caller for a key leads the load; everyone else awaits the leader's promise.
 *
 * The rules that make it safe (Go's singleflight, moka, HybridCache):
 *
 * - **A flight deletes only itself**: the map entry is removed only if it is
 *   still the flight's own entry, so a finished flight never removes the next
 *   one.
 * - **Delete and invalidation forget the flight** (`forget`/`forgetAll`):
 *   callers arriving afterwards start a new load instead of joining one whose
 *   result is already stale; the forgotten leader's write is dropped by the
 *   core (it checks the flight is still current before storing).
 * - **Cancellation is collective**: the loader's `AbortSignal` aborts only
 *   when *every* waiter has aborted, so one impatient caller cannot cancel
 *   work others wait on (HybridCache's rule). A caller whose signal has
 *   already aborted neither leads nor joins, and a flight every waiter left
 *   is never joined (`joinable`): a caller arriving after it, such as one
 *   still in the shared read when the last waiter aborted, leads a new one.
 * - **A rejection is shared, never cached**: every waiter rejects with the
 *   one error, and the next call runs the loader again.
 * - **The read before a load is shared too** (`shareRead`): the callers that
 *   ask while one read of a key runs await that read, and a read that a
 *   flight for its key settled under is told so (it may have missed the
 *   flight's write) and reads again. Without this, a backend whose reads
 *   queue for longer than the load (MongoDB under a 1,000-caller stampede)
 *   answered some callers' misses after the first flight had settled, and
 *   they led a second load (found by the bench).
 */

/** The suffixes `shareRead` keys a read under: none for a read through the L1 tier, `"\nl2"` for one that bypasses it. */
export const READ_SUFFIXES = ["", "\nl2"] as const;

/** One in-flight load. */
export interface Flight<T> {
  /** What every waiter awaits. */
  promise: Promise<T>;
  /** Aborts the loader's signal; fired when every waiter aborted, or on the hard timeout. */
  abort: () => void;
  /** The loader's signal. */
  signal: AbortSignal;
  /** How many callers wait on this flight right now. */
  waiters: number;
  /** How many callers have aborted their wait. */
  aborted: number;
  /** Whether the leader's own work has settled (its write may still be pending). */
  settled: boolean;
  /** A background refresh (stale-while-revalidate, eager refresh): a caller is served the stale value rather than joining it. */
  background: boolean;
  /** Set when every waiter aborted and the loader's signal fired for it: nobody joins it again, and the next caller leads a new flight. */
  abandoned: boolean;
}

/** One driver read shared by the callers that asked for its key while it ran. */
interface SharedRead<TRead> {
  /** What every caller of the read awaits; `undefined` only while the read is being started. */
  promise: Promise<TRead> | undefined;
  /** Set when a flight for the read's key settled while it ran: its write may have landed after the read looked. */
  overtaken: boolean;
}

/**
 * The flight map of one cache, shared by its namespace views (flights are
 * keyed by namespace + stored key). `TValue` is what a flight's load
 * answers, `TRead` what a shared read answers.
 */
export class FlightMap<TValue, TRead> {
  readonly #flights = new Map<string, Flight<TValue>>();
  /** The reads running, by flight key plus the read's tier suffix. */
  readonly #reads = new Map<string, SharedRead<TRead>>();
  /** The promise a flight holds until {@link bind} gives it its own: one, shared. */
  readonly #unbound: Promise<TValue>;

  constructor(
    /** What a flight's promise answers until it is bound; the leader binds it before anyone can join. */
    unbound: TValue,
  ) {
    this.#unbound = Promise.resolve(unbound);
  }

  /** The flight for `key`, when one is running (an abandoned one included: its leader asks whether it is still current). */
  get(key: string): Flight<TValue> | undefined {
    return this.#flights.get(key);
  }

  /** The flight for `key` a caller may join: one running that its waiters have not all left. */
  joinable(key: string): Flight<TValue> | undefined {
    const flight = this.get(key);
    return flight === undefined || flight.abandoned ? undefined : flight;
  }

  /**
   * Registers a new flight led by this caller; `undefined` when a joinable
   * one already runs for `key`. An abandoned flight is replaced: its leader
   * then finds it is no longer current, and its write is dropped.
   */
  lead(key: string, background = false): Flight<TValue> | undefined {
    if (this.joinable(key) !== undefined) {
      return undefined;
    }
    const controller = new AbortController();
    const flight: Flight<TValue> = {
      promise: this.#unbound,
      abort: () => controller.abort(),
      signal: controller.signal,
      waiters: 1,
      aborted: 0,
      settled: false,
      background,
      abandoned: false,
    };
    this.#flights.set(key, flight);
    return flight;
  }

  /** What {@link lead}'s flight resolves to; binds the promise after the leader's work is built. */
  bind(key: string, flight: Flight<TValue>, promise: Promise<TValue>): void {
    flight.promise = promise;
    // The promise's rejection reaches every waiter through the flight; keep
    // it from reading as unhandled when nobody is attached yet.
    promise.catch(() => {});
  }

  /** Joins a running flight: one more waiter. */
  join(flight: Flight<TValue>): Promise<TValue> {
    flight.waiters++;
    return flight.promise;
  }

  /**
   * A caller with an `AbortSignal` stops waiting. When every waiter has
   * aborted, the flight's own signal aborts — the loader's cue that nobody
   * wants the result.
   */
  leaveOnAbort(flight: Flight<TValue>, signal: AbortSignal): void {
    if (signal.aborted) {
      this.#aborted(flight);
      return;
    }
    signal.addEventListener("abort", () => this.#aborted(flight), {
      once: true,
    });
  }

  /**
   * The read running for `key` (a flight key, plus `suffix` when the read
   * differs by tier), joined; or a new one, started by `run`. `run` gets
   * `overtaken()`, which answers whether a flight for `key` has settled since
   * the read began — its write may have landed after the read looked, so a
   * miss is not to be trusted — and clears the mark.
   */
  shareRead(
    key: string,
    suffix: string,
    run: (overtaken: () => boolean) => Promise<TRead>,
  ): Promise<TRead> {
    const readKey = key + suffix;
    const running = this.#reads.get(readKey)?.promise;
    if (running !== undefined) {
      return running;
    }
    const read: SharedRead<TRead> = { promise: undefined, overtaken: false };
    this.#reads.set(readKey, read);
    const promise = (async () => {
      try {
        return await run(() => {
          const overtaken = read.overtaken;
          read.overtaken = false;
          return overtaken;
        });
      } finally {
        if (this.#reads.get(readKey) === read) {
          this.#reads.delete(readKey);
        }
      }
    })();
    read.promise = promise;
    return promise;
  }

  /** Removes the flight for `key`, only when it is still `flight` itself, and tells the reads running for `key` that it settled. */
  settle(key: string, flight: Flight<TValue>): void {
    flight.settled = true;
    if (this.#flights.get(key) === flight) {
      this.#flights.delete(key);
    }
    for (const suffix of READ_SUFFIXES) {
      const read = this.#reads.get(key + suffix);
      if (read !== undefined) {
        read.overtaken = true;
      }
    }
  }

  /** Forgets the flight for `key` (a delete landed): its leader's write is dropped by the core. */
  forget(key: string): void {
    this.#flights.delete(key);
  }

  /** Forgets every flight whose key carries the `prefix` (a namespace's, on `clear`/`invalidateTags`). */
  forgetAll(prefix: string): void {
    for (const key of [...this.#flights.keys()]) {
      if (key.startsWith(prefix)) {
        this.#flights.delete(key);
      }
    }
  }

  #aborted(flight: Flight<TValue>): void {
    flight.aborted++;
    if (flight.aborted >= flight.waiters && !flight.settled) {
      flight.abandoned = true;
      flight.abort();
    }
  }
}
