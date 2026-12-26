/**
 * An in-memory session pair: two ends of one ordered, reliable channel of
 * frames, for testing a session without a network. One end is an
 * `ExecutorSessionIO` (the executor's), the other a `DuplexSession` (the
 * gateway's), so the same pair drives `acceptSession()` and a session
 * facet's `open()`.
 *
 * Faults are planted on the pair: `drop()` ends both directions as a cut
 * would (what was held is lost with it), `hold()` stops delivering to one
 * side until `release()`, and `tamper` rewrites a frame on its way.
 */

import type { DuplexSession, TransportClose } from "../../lib/provider/index";
import type { ExecutorSessionIO } from "../../lib/remote";

/** An async queue of frames: what one side reads. */
class FrameQueue implements AsyncIterable<Uint8Array> {
  readonly #items: Uint8Array[] = [];
  #waiting: ((result: IteratorResult<Uint8Array>) => void) | undefined;
  #ended = false;
  /** While held, frames wait here. */
  held = false;

  push(frame: Uint8Array): void {
    if (this.#ended) {
      return;
    }
    this.#items.push(frame);
    this.#flush();
  }

  release(): void {
    this.held = false;
    this.#flush();
  }

  end(): void {
    this.#ended = true;
    this.#flush();
  }

  #flush(): void {
    if (this.#waiting === undefined) {
      return;
    }
    if (!this.held && this.#items.length > 0) {
      const waiting = this.#waiting;
      this.#waiting = undefined;
      waiting({ value: this.#items.shift()!, done: false });
    } else if (this.#ended) {
      const waiting = this.#waiting;
      this.#waiting = undefined;
      waiting({ value: undefined, done: true });
    }
  }

  [Symbol.asyncIterator](): AsyncIterator<Uint8Array> {
    return {
      next: () =>
        new Promise((resolve) => {
          this.#waiting = resolve;
          this.#flush();
        }),
      return: async () => {
        this.end();
        return { value: undefined, done: true };
      },
    };
  }
}

/** What {@link sessionPair} gives a test. */
export interface SessionPair {
  /** The executor's end. */
  executor: ExecutorSessionIO;
  /** The gateway's end. */
  gateway: DuplexSession;
  /** Every frame sent, in order, as text: `g` from the gateway, `e` from the executor. */
  wire: { from: "g" | "e"; text: string }[];
  /** Cuts the channel, as a dropped connection does. */
  drop: () => void;
  /** Stops delivering to `side` until {@link SessionPair.release}. */
  hold: (side: "g" | "e") => void;
  /** Delivers what was held. */
  release: (side: "g" | "e") => void;
  /** Rewrites each frame on its way, when set. */
  tamper?: (from: "g" | "e", text: string) => string | null;
}

/** Makes one in-memory pair. */
export function sessionPair(label = "memory"): SessionPair {
  const toExecutor = new FrameQueue();
  const toGateway = new FrameQueue();
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  let settle!: (close: TransportClose) => void;
  const closed = new Promise<TransportClose>((resolve) => {
    settle = resolve;
  });
  let open = true;
  const finish = (close: TransportClose): void => {
    if (!open) {
      return;
    }
    open = false;
    toExecutor.end();
    toGateway.end();
    settle(close);
  };
  const pair: SessionPair = {
    wire: [],
    drop: () => finish({ clean: false, reason: "dropped" }),
    hold: (side) => {
      (side === "g" ? toGateway : toExecutor).held = true;
    },
    release: (side) => (side === "g" ? toGateway : toExecutor).release(),
    executor: undefined as never,
    gateway: undefined as never,
  };
  const carry = (from: "g" | "e", frame: Uint8Array): void => {
    if (!open) {
      throw new Error("The channel is closed");
    }
    let text = decoder.decode(frame);
    pair.wire.push({ from, text });
    if (pair.tamper !== undefined) {
      const changed = pair.tamper(from, text);
      if (changed === null) {
        return;
      }
      text = changed;
    }
    (from === "g" ? toExecutor : toGateway).push(encoder.encode(text));
  };
  pair.executor = {
    capabilities: { encoding: "text" },
    label,
    send: async (frame) => carry("e", frame),
    frames: toExecutor,
    close: async (options) =>
      finish({
        clean: true,
        ...(options?.reason === undefined ? {} : { reason: options.reason }),
      }),
  };
  pair.gateway = {
    label,
    send: async (frame) => carry("g", frame),
    frames: toGateway,
    closed,
    close: async (options) =>
      finish({
        clean: true,
        ...(options?.code === undefined ? {} : { code: options.code }),
        ...(options?.reason === undefined ? {} : { reason: options.reason }),
      }),
    bufferedBytes: () => 0,
  };
  return pair;
}
