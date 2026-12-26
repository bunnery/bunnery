/**
 * The executor registry of a worker that listens: executors dial in, and
 * each connection is checked here before it becomes a session.
 *
 * It is binding-agnostic. A reverse facet's `listen()` yields one
 * `DuplexSession` per connection, whatever carries it (a WebSocket, a TCP
 * or Unix socket); the registry reads its first frame, the executor's
 * `hello`, and admits it only when:
 *
 * - the frame's MAC verifies with the target's secret (else
 *   `SIGNATURE_INVALID`);
 * - its `t` is within the replay window and its nonce is new (else
 *   `SIGNATURE_TIMESTAMP` or `REPLAYED`);
 * - it is an executor's, with the handshake document a `welcome` would
 *   carry (else `VALIDATION`), in a protocol version in common (else
 *   `UNSUPPORTED_PROTOCOL`);
 * - its `name` is one the target's `executors` accepts, when it names any
 *   (else `EXECUTOR_UNKNOWN`);
 * - it passes the facet's own admission check, when the facet registered
 *   one with {@link registerAdmission}: a worker gateway's `requireIsolation`
 *   (else `ISOLATION_REQUIRED`).
 *
 * A refused connection is closed with the code, which a binding maps to its
 * own (a WebSocket's 4401 or 4403); nothing else crosses it. An admitted one
 * goes to the session pool, which answers the `welcome` (resuming the
 * session the `hello` names, when it still holds it) and carries it from
 * then on exactly as a session the worker dialled.
 */

import type {
  DuplexSession,
  ExecuteFacet,
  TransportCapabilities,
} from "../../provider/execute";
import type { Logger } from "../../shared/logger";
import type { RemoteNonceStore } from "../../remote/nonce";
import type { FrameMessage } from "../../remote/protocol/frame";
import type {
  CloseMessage,
  HelloMessage,
  WelcomeMessage,
} from "../../remote/types";
import type { EndpointSessions } from "./sessions";
import { WORKER_PROTOCOL_VERSION } from "../../remote/constants";
import { nodeHmacSha256 } from "../../remote/host/mac";
import { createRemoteNonceCache } from "../../remote/nonce";
import {
  admitHello,
  FRAME_NONCE_PATTERN,
  HELLO_SID,
} from "../../remote/protocol/frame";
import { datagramLinkOf } from "../../remote/protocol/datagram";
import { SessionChannel } from "../../remote/protocol/session";
import { parseRemoteMessage } from "../../remote/schemas";

/** How long an executor has to send `hello` once its connection opens, in ms. */
const HELLO_TIMEOUT_MS = 10_000;

/** The first wait before listening again after the listener failed, in ms. */
const RELISTEN_MS = 1_000;

/** The longest wait between two tries to listen, in ms. */
const RELISTEN_CAP_MS = 30_000;

/** Why a connection was refused, as its close names it. */
export type ListenerRefusal =
  | "SIGNATURE_INVALID"
  | "SIGNATURE_TIMESTAMP"
  | "REPLAYED"
  | "VALIDATION"
  | "UNSUPPORTED_PROTOCOL"
  | "EXECUTOR_UNKNOWN"
  | "ISOLATION_REQUIRED";

/** A refusal of an admission check: why, as the close names it, and what is wrong. */
export interface ListenerAdmissionRefusal {
  /** Why, as the close names it. */
  readonly code: ListenerRefusal;
  /** What is wrong, safe to log. */
  readonly detail: string;
}

/** A check on an authentic executor's `hello`, after every other one: a refusal, or `undefined` to admit it. */
export type ListenerAdmission = (
  hello: HelloMessage,
) => ListenerAdmissionRefusal | undefined;

/** The admission checks facets registered, by facet. */
const ADMISSIONS = new WeakMap<ExecuteFacet, ListenerAdmission>();

/**
 * Registers `admit` as `facet`'s admission check: a worker that listens
 * through `facet` runs it on every executor's `hello` that passed the
 * protocol's checks. Internal: no public type names it.
 */
export function registerAdmission(
  facet: ExecuteFacet,
  admit: ListenerAdmission,
): void {
  ADMISSIONS.set(facet, admit);
}

/** The admission check `facet` registered, if any. */
export function admissionOf(
  facet: ExecuteFacet | undefined,
): ListenerAdmission | undefined {
  return facet === undefined ? undefined : ADMISSIONS.get(facet);
}

/** A refused `hello` whose MAC verified: what a signed refusal is bound to. */
export interface VerifiedHello {
  /** The hello's nonce, the refusal's session id. */
  nonce: string;
  /** Which of the keys verified it, the one the refusal is MAC'd with. */
  keyIndex: number;
}

/** How the registry is set up. */
export interface ExecutorListenerOptions {
  /** Starts listening: one channel per executor connection, ending when `signal` aborts. */
  listen: (signal: AbortSignal) => AsyncIterable<DuplexSession>;
  /** The secret's keys as UTF-8 bytes: the first signs, any verifies. */
  keys: readonly Uint8Array[];
  /** The pool an admitted session joins. */
  pool: EndpointSessions;
  /** The executor names accepted; `undefined` accepts any executor holding the secret. */
  executors?: readonly string[];
  /** This worker's own direct address, sent as `welcome.resumeAt`. */
  advertise?: string;
  /** A last check on each `hello`, after the protocol's: the facet's own, from {@link admissionOf}. */
  admit?: ListenerAdmission;
  /** Where `hello` nonces are remembered. Default: a bounded in-memory cache. */
  nonces?: RemoteNonceStore;
  /** The largest frame accepted, in bytes, when the binding declares one. */
  maxFrameBytes?: number;
  /** The binding's frame encoding: `"text"` lines (the default) or `"binary"` frames. */
  encoding?: "text" | "binary";
  /**
   * The binding's capabilities, read for each connection: a provider's
   * facet is known only once it has begun to listen. What it declares wins
   * over `encoding` and `maxFrameBytes`.
   */
  capabilities?: () =>
    Pick<TransportCapabilities, "encoding" | "maxFrameBytes"> | undefined;
  /** What the logs name the listener by: its address. */
  label: string;
  /** The worker's logger. */
  logger: Logger;
  /**
   * Closes a connection refused with `code`. Default: the channel's own
   * `close({ code, reason })`. A binding that can carry a signed refusal
   * frame first sends it here; `verified` is set when the hello's MAC
   * verified, so the refusal can be MAC'd for the executor to trust.
   */
  refuse?: (
    duplex: DuplexSession,
    code: ListenerRefusal,
    detail: string,
    verified: VerifiedHello | undefined,
  ) => Promise<void>;
}

/** The registry: admits the executors that dial in, and hands their sessions to the pool. */
export class ExecutorListener {
  readonly #options: ExecutorListenerOptions;
  readonly #nonces: RemoteNonceStore;
  readonly #accepted: ReadonlySet<string> | undefined;
  /** Aborted by {@link stop}: ends the listener and every wait. */
  readonly #stopping = new AbortController();
  /** The listening loop, once started. */
  #running: Promise<void> | undefined;
  /** Connections whose `hello` is still being read. */
  readonly #pending = new Set<DuplexSession>();
  /** Connections refused since the start, by code, for the record and tests. */
  readonly refused = new Map<ListenerRefusal, number>();

  constructor(
    /** How it is set up. */
    options: ExecutorListenerOptions,
  ) {
    this.#options = options;
    this.#nonces = options.nonces ?? createRemoteNonceCache();
    this.#accepted =
      options.executors === undefined ? undefined : new Set(options.executors);
  }

  /** Starts listening, once; later calls do nothing. */
  start(): void {
    this.#running ??= this.#loop();
  }

  /** Stops listening and closes the connections still in their handshake. */
  async stop(): Promise<void> {
    this.#stopping.abort();
    for (const duplex of this.#pending) {
      await duplex.close({ code: "DRAINING" }).catch(() => {});
    }
    await this.#running;
  }

  /** Listens until stopped, listening again with backoff after a failure. */
  async #loop(): Promise<void> {
    const signal = this.#stopping.signal;
    let wait = RELISTEN_MS;
    while (!signal.aborted) {
      try {
        for await (const duplex of this.#options.listen(signal)) {
          wait = RELISTEN_MS;
          if (signal.aborted) {
            await duplex.close({ code: "DRAINING" }).catch(() => {});
            break;
          }
          void this.accept(duplex);
        }
      } catch (error) {
        if (signal.aborted) {
          return;
        }
        this.#options.logger.error(
          `The remote worker could not listen on ${this.#options.label}: ${error instanceof Error ? error.message : String(error)}`,
          { endpoint: this.#options.label, error },
        );
      }
      if (signal.aborted) {
        return;
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(done, wait * (0.5 + Math.random() / 2));
        function done(): void {
          clearTimeout(timer);
          signal.removeEventListener("abort", done);
          resolve();
        }
        signal.addEventListener("abort", done, { once: true });
      });
      wait = Math.min(wait * 2, RELISTEN_CAP_MS);
    }
  }

  /** Reads one connection's `hello` and admits it or refuses it. */
  async accept(duplex: DuplexSession): Promise<void> {
    this.#pending.add(duplex);
    const frames = duplex.frames[Symbol.asyncIterator]();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const first = await Promise.race([
        frames.next(),
        new Promise<"timeout">((resolve) => {
          timer = setTimeout(() => resolve("timeout"), HELLO_TIMEOUT_MS);
        }),
        new Promise<"stopped">((resolve) => {
          if (this.#stopping.signal.aborted) {
            resolve("stopped");
          }
          this.#stopping.signal.addEventListener(
            "abort",
            () => resolve("stopped"),
            { once: true },
          );
        }),
      ]);
      clearTimeout(timer);
      if (first === "stopped") {
        await duplex.close({ code: "DRAINING" }).catch(() => {});
        return;
      }
      if (first === "timeout" || first.done === true) {
        this.#options.logger.debug(
          `A connection to ${this.#options.label} sent no hello`,
          { endpoint: this.#options.label, session: duplex.label },
        );
        await duplex.close().catch(() => {});
        return;
      }
      const admitted = await this.#admit(first.value);
      if (!admitted.ok) {
        this.refused.set(
          admitted.code,
          (this.refused.get(admitted.code) ?? 0) + 1,
        );
        this.#options.logger.warn(
          `An executor's connection to ${this.#options.label} was refused (${admitted.code}): ${admitted.detail}`,
          {
            endpoint: this.#options.label,
            session: duplex.label,
            code: admitted.code,
          },
        );
        await (
          this.#options.refuse?.(
            duplex,
            admitted.code,
            admitted.detail,
            admitted.verified,
          ) ?? duplex.close({ code: admitted.code, reason: admitted.code })
        ).catch(() => {});
        return;
      }
      this.#pending.delete(duplex);
      await this.#options.pool.arrive({
        duplex,
        frames,
        hello: admitted.hello,
        document: admitted.document,
        keyIndex: admitted.keyIndex,
        ...(this.#options.advertise === undefined
          ? {}
          : { resumeAt: this.#options.advertise }),
      });
    } catch (error) {
      clearTimeout(timer);
      this.#options.logger.debug(
        `A connection to ${this.#options.label} failed in its handshake: ${error instanceof Error ? error.message : String(error)}`,
        { endpoint: this.#options.label, session: duplex.label },
      );
      await duplex.close().catch(() => {});
    } finally {
      this.#pending.delete(duplex);
    }
  }

  /** The checks on a `hello`, in order; the hello and its document when it passes. */
  async #admit(frame: Uint8Array): Promise<
    | {
        /** Admitted. */
        ok: true;
        /** The hello. */
        hello: HelloMessage;
        /** The executor's handshake document, welcome-shaped. */
        document: WelcomeMessage;
        /** Which of the keys verified the hello: the session's key. */
        keyIndex: number;
      }
    | {
        /** Refused. */
        ok: false;
        /** Why, as the close names it. */
        code: ListenerRefusal;
        /** What is wrong, safe to log. */
        detail: string;
        /** Set when the hello's MAC verified. */
        verified?: VerifiedHello | undefined;
      }
  > {
    const declared = this.#options.capabilities?.();
    const encoding = declared?.encoding ?? this.#options.encoding;
    const maxFrameBytes =
      declared?.maxFrameBytes ?? this.#options.maxFrameBytes;
    // A throwaway channel verifies the hello: no session exists yet.
    const opening = new SessionChannel({
      role: "g",
      keys: this.#options.keys,
      mac: nodeHmacSha256,
      send: async () => {},
      ...(encoding === undefined ? {} : { encoding }),
      ...(maxFrameBytes === undefined ? {} : { maxFrameBytes }),
    });
    const opened = await opening.receiveHandshake(frame, HELLO_SID);
    if (!opened.ok) {
      return {
        ok: false,
        code: "SIGNATURE_INVALID",
        detail: `its hello does not verify (${opened.detail}): the two sides do not share the key, or something on the way changed it`,
      };
    }
    const keyIndex = opened.keyIndex;
    const sent = opened.message.nonce;
    const verified =
      typeof sent === "string" && FRAME_NONCE_PATTERN.test(sent)
        ? { nonce: sent, keyIndex }
        : undefined;
    const parsed = parseRemoteMessage(opened.message);
    if (!parsed.ok || parsed.value.op !== "hello") {
      return {
        ok: false,
        code: "VALIDATION",
        detail: "its first frame is not a valid hello",
        ...(verified === undefined ? {} : { verified }),
      };
    }
    const hello: HelloMessage = parsed.value;
    const fresh = await admitHello(opened.message, { nonces: this.#nonces });
    if (!fresh.ok) {
      return {
        ok: false,
        verified,
        code: fresh.code === "malformed" ? "VALIDATION" : fresh.code,
        detail: fresh.detail,
      };
    }
    if (hello.role !== "executor") {
      return {
        ok: false,
        verified,
        code: "VALIDATION",
        detail: `its hello is a ${hello.role}'s: only executors dial a listening worker`,
      };
    }
    if (!hello.protocols.includes(WORKER_PROTOCOL_VERSION)) {
      return {
        ok: false,
        verified,
        code: "UNSUPPORTED_PROTOCOL",
        detail: `it speaks protocol ${hello.protocols.join(", ")}, and this worker ${WORKER_PROTOCOL_VERSION}`,
      };
    }
    if (
      hello.names === undefined ||
      hello.maxBatch === undefined ||
      hello.maxDurationMs === undefined ||
      hello.capacity === undefined
    ) {
      return {
        ok: false,
        verified,
        code: "VALIDATION",
        detail:
          "an executor's hello carries its handshake document: names, maxBatch, maxDurationMs and capacity",
      };
    }
    if (
      this.#accepted !== undefined &&
      (hello.name === undefined || !this.#accepted.has(hello.name))
    ) {
      return {
        ok: false,
        verified,
        code: "EXECUTOR_UNKNOWN",
        detail:
          hello.name === undefined
            ? "it names no executor, and this worker accepts only those it lists"
            : `this worker does not accept an executor named ${JSON.stringify(hello.name)}`,
      };
    }
    const refusal = this.#options.admit?.(hello);
    if (refusal !== undefined) {
      return { ok: false, code: refusal.code, detail: refusal.detail };
    }
    const document: WelcomeMessage = {
      op: "welcome",
      v: hello.v,
      protocol: WORKER_PROTOCOL_VERSION,
      role: "executor",
      nonce: hello.nonce,
      ...(hello.name === undefined ? {} : { name: hello.name }),
      ...(hello.runtime === undefined ? {} : { runtime: hello.runtime }),
      ...(hello.sdk === undefined ? {} : { sdk: hello.sdk }),
      names: hello.names,
      ...(hello.runners === undefined ? {} : { runners: hello.runners }),
      maxBatch: hello.maxBatch,
      maxDurationMs: hello.maxDurationMs,
      ...(hello.maxMessageBytes === undefined
        ? {}
        : { maxMessageBytes: hello.maxMessageBytes }),
      ...(hello.timing === undefined ? {} : { timing: hello.timing }),
      capacity: hello.capacity,
      ...(hello.features === undefined ? {} : { features: hello.features }),
      resumed: null,
      now: hello.at ?? Date.now(),
    };
    return { ok: true, hello, document, keyIndex };
  }
}

/**
 * The refusal a binary binding sends: a stream has no close reason of its
 * own, so when the hello's MAC verified, a MAC'd `close` at seq 0 goes in
 * the welcome's place first, under the key that verified the hello and
 * bound to its nonce, for the executor to read the code from. A hello that
 * did not verify gets the bare close: nothing signed answers a stranger.
 */
export function binaryRefusal(
  /** The secret's keys as UTF-8 bytes, as the registry holds them. */
  keys: readonly Uint8Array[],
  /** The largest frame the binding carries. */
  maxFrameBytes: () => number | undefined,
): NonNullable<ExecutorListenerOptions["refuse"]> {
  return async (duplex, code, _detail, verified) => {
    if (verified !== undefined) {
      const limit = maxFrameBytes();
      const link = datagramLinkOf(duplex);
      const channel = new SessionChannel({
        role: "g",
        keys,
        mac: nodeHmacSha256,
        encoding: "binary",
        send: duplex.send,
        ...(limit === undefined ? {} : { maxFrameBytes: limit }),
        // On a datagram binding the refusal carries the connection id, and
        // is no larger than the hello it answers.
        ...(link === undefined ? {} : { datagram: link }),
      });
      channel.useKey(verified.keyIndex);
      const close: CloseMessage = {
        op: "close",
        code,
        ...(code === "UNSUPPORTED_PROTOCOL"
          ? { supported: [WORKER_PROTOCOL_VERSION] }
          : {}),
        at: Date.now(),
      };
      await channel
        .handshake(close as unknown as FrameMessage, verified.nonce)
        .catch(() => {});
    }
    await duplex.close({ code, reason: code });
  };
}
