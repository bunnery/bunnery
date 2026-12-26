/**
 * One side of a session's text-frame channel: what both the gateway and the
 * executor do with each frame once a session transport hands it over.
 *
 * - **Sending** numbers each sequenced frame (`seq` from 1), carries the
 *   last `seq` delivered from the peer as `ack`, MACs it under the session
 *   id and this side's role, and hands the line to the transport in order:
 *   sends are chained, so `seq` order is send order even when callers do not
 *   wait for each other.
 * - **Receiving** verifies the MAC under the session id and the **peer's**
 *   role, then the order (`TextFrameWindow`): a duplicate is dropped, a gap
 *   or an acknowledgement of a frame never sent ends the session.
 *
 * The handshake frames (`hello`, `welcome`) are MAC'd before the session id
 * exists: `hello` with `-`, `welcome` with the `hello`'s nonce.
 *
 * **The reliability layer.** Every sequenced frame is kept, as the exact
 * line sent, in an **outbox** until the peer acknowledges it, so a session
 * whose channel drops can be resumed on another: {@link SessionChannel.detach}
 * keeps sending into the outbox only, and {@link SessionChannel.attach}
 * drops what the peer says it received and replays the rest byte for byte,
 * before anything new. The outbox is bounded (`outboxBytes`): a send waits
 * while it is full, so a peer that stops acknowledging slows its sender
 * rather than growing it; a single frame larger than the bound is let
 * through only into an empty outbox. A side that has delivered a frame and
 * sends nothing within `ackDelayMs` sends a bare `ack`. Internal;
 * browser-safe.
 */

import type { HmacSha256 } from "../mac";
import type { FrameMessage, FrameRole } from "./frame";
import { utf8 } from "../mac";
import { decodeTextFrame, encodeTextFrame, HELLO_SID } from "./frame";
import { TextFrameWindow } from "./sequence";

/** The largest frame a session takes by default, in UTF-8 bytes: 16 MiB. */
export const SESSION_MAX_FRAME_BYTES = 16 * 1024 * 1024;

/** The outbox bound by default, in bytes: 4 MiB. */
export const SESSION_OUTBOX_BYTES = 4 * 1024 * 1024;

/** How long a side waits for a frame of its own to carry an acknowledgement before it sends a bare `ack`, by default, in ms. */
export const SESSION_ACK_DELAY_MS = 50;

/**
 * How many UTF-8 bytes a frame carrying `message` takes, its header included:
 * the magic, `seq`, `ack` and MAC, about 70 bytes, are counted as 96.
 */
export function messageFrameBytes(message: object): number {
  return new TextEncoder().encode(JSON.stringify(message)).byteLength + 96;
}

/** What {@link SessionChannel.receive} found in one frame. */
export type SessionReceipt =
  | {
      /** A verified message, in order: act on it. */
      kind: "message";
      /** It. */
      message: FrameMessage;
    }
  | {
      /** Nothing to act on: a duplicate, or a bare `ack`. */
      kind: "drop";
    }
  | {
      /** The session cannot go on: close it with `code`. */
      kind: "fatal";
      /** The close code: `SIGNATURE_INVALID`, `SEQUENCE_GAP`, `FRAME_TOO_LARGE` or `VALIDATION`. */
      code: string;
      /** What is wrong, safe to log. */
      detail: string;
    };

/** How a channel is built. */
export interface SessionChannelOptions {
  /** This side's role: `"g"` for the gateway, `"e"` for the executor. */
  role: FrameRole;
  /** The secret's keys as UTF-8 bytes: the first signs, any verifies. */
  keys: readonly Uint8Array[];
  /** The MAC implementation. */
  mac: HmacSha256;
  /** Hands one frame to the transport. Rejects when the channel is gone. */
  send: (frame: Uint8Array) => Promise<void>;
  /** The longest frame accepted, in UTF-8 bytes. Default {@link SESSION_MAX_FRAME_BYTES}. */
  maxFrameBytes?: number;
  /** The outbox bound, in bytes: a send waits while it is full. Default {@link SESSION_OUTBOX_BYTES}. */
  outboxBytes?: number;
  /**
   * How long after delivering a frame to send a bare `ack` when nothing else
   * has carried the acknowledgement, in ms. Default
   * {@link SESSION_ACK_DELAY_MS}; `undefined` in the options means the
   * default, and a negative value turns bare acks off.
   */
  ackDelayMs?: number;
  /**
   * Told each time a send finds the outbox full and waits: a peer that is
   * not acknowledging. A detached session's owner gives up resuming here.
   */
  onFull?: () => void;
}

/** One sequenced frame waiting for the peer's acknowledgement. */
interface OutboxEntry {
  /** Its `seq`. */
  readonly seq: number;
  /** The line exactly as sent, for a replay byte for byte. */
  readonly bytes: Uint8Array;
}

/** Thrown to a send waiting for room when the channel is disposed. */
export class SessionChannelClosed extends Error {
  constructor() {
    super("The session has ended");
    this.name = "SessionChannelClosed";
  }
}

/** The text of a frame as the transport handed it over. */
const decoder = new TextDecoder("utf-8", { fatal: false, ignoreBOM: true });

/** A frame's bytes as a line, without a trailing line break a transport may keep. */
export function frameText(frame: Uint8Array): string {
  const text = decoder.decode(frame);
  return text.endsWith("\r\n")
    ? text.slice(0, -2)
    : text.endsWith("\n")
      ? text.slice(0, -1)
      : text;
}

/** One side of one session's frame channel. */
export class SessionChannel {
  /** This side's role. */
  readonly role: FrameRole;
  /** The peer's role: the `dir` its frames are MAC'd with. */
  readonly peer: FrameRole;
  /** The session id, once the handshake has made one. */
  #sid: string | undefined;
  /** The last `seq` this side sent. */
  #sent = 0;
  /** What has been delivered from the peer, and what it has acknowledged. */
  readonly #window = new TextFrameWindow();
  /** The send chain: each frame goes out after the one before it. */
  #chain: Promise<void> = Promise.resolve();
  /** The construction options. */
  readonly #options: SessionChannelOptions;
  /** Where frames go now; `undefined` while detached. */
  #transport: ((frame: Uint8Array) => Promise<void>) | undefined;
  /** Sequenced frames not yet acknowledged, oldest first, from {@link #head}. */
  #outbox: OutboxEntry[] = [];
  /** The index of the oldest frame still in {@link #outbox}. */
  #head = 0;
  /** The bytes held in the outbox. */
  #held = 0;
  /** The outbox bound. */
  readonly #limit: number;
  /** Sends waiting for room in the outbox, woken on each acknowledgement. */
  #waiting: { wake: () => void; fail: (error: Error) => void }[] = [];
  /** The highest `ack` this side has put on the wire. */
  #ackSent = 0;
  /** The bare-ack timer, while one is due. */
  #ackTimer: ReturnType<typeof setTimeout> | undefined;
  /** The bare-ack delay, or `-1` for none. */
  readonly #ackDelay: number;
  /** Set once disposed: nothing more is sent. */
  #disposed = false;

  constructor(
    /** How the channel signs, verifies and sends. */
    options: SessionChannelOptions,
  ) {
    this.#options = options;
    this.role = options.role;
    this.peer = options.role === "g" ? "e" : "g";
    this.#transport = options.send;
    this.#limit = options.outboxBytes ?? SESSION_OUTBOX_BYTES;
    this.#ackDelay = options.ackDelayMs ?? SESSION_ACK_DELAY_MS;
  }

  /** The session id, once set. */
  get sid(): string | undefined {
    return this.#sid;
  }

  /** The last `seq` delivered from the peer. */
  get delivered(): number {
    return this.#window.delivered;
  }

  /** The last `seq` this side sent: right after {@link send}, the frame's own. */
  get sent(): number {
    return this.#sent;
  }

  /** The highest `seq` of this side's the peer has acknowledged. */
  get acknowledged(): number {
    return this.#window.peerAck;
  }

  /** The bytes waiting in the outbox for the peer's acknowledgement. */
  get outboxBytes(): number {
    return this.#held;
  }

  /** Whether frames go to a transport now, rather than only to the outbox. */
  get attached(): boolean {
    return this.#transport !== undefined;
  }

  /** Sets the session id, once the handshake is done. */
  begin(sid: string): void {
    this.#sid = sid;
  }

  /**
   * Stops handing frames to the transport: the channel dropped. Sends go on
   * into the outbox, to be replayed by {@link attach}.
   */
  detach(): void {
    this.#transport = undefined;
    clearTimeout(this.#ackTimer);
    this.#ackTimer = undefined;
  }

  /**
   * Carries the session on a new channel, once a resume is agreed:
   * `received` is the last `seq` of this side's the peer says it has. What
   * it has leaves the outbox; the rest is sent again, byte for byte and in
   * order, ahead of anything sent from now on.
   *
   * @throws {Error} when the peer claims a frame this side never sent.
   */
  attach(
    send: (frame: Uint8Array) => Promise<void>,
    received: number,
    first?: {
      /** A handshake message sent before the replay: the resuming `welcome`. */
      readonly message: FrameMessage;
      /** The session id it is MAC'd with: the `hello`'s nonce. */
      readonly sid: string;
    },
  ): void {
    if (!this.canAttach(received)) {
      throw new Error(
        `The peer resumes from frame ${received}, and only ${this.#sent} were sent`,
      );
    }
    this.#acknowledge(received);
    this.#transport = send;
    const sent = this.#chain.then(async () => {
      if (first !== undefined) {
        await send(
          utf8(
            await encodeTextFrame(first.message, {
              sid: first.sid,
              dir: this.role,
              seq: 0,
              ack: 0,
              key: this.#options.keys[0],
              mac: this.#options.mac,
            }),
          ),
        );
      }
      // Read when the chain reaches it, so a frame a send was still
      // encoding when attach() ran is replayed once, not twice or never.
      for (const entry of this.#outbox.slice(this.#head)) {
        if (this.#transport !== send) {
          return;
        }
        await send(entry.bytes);
      }
    });
    this.#chain = sent.catch(() => {});
    if (this.#window.delivered > this.#ackSent) {
      this.#scheduleAck();
    }
  }

  /**
   * Whether a resume from `received` can be honoured: the peer cannot have
   * received more than was sent, nor less than it acknowledged already.
   */
  canAttach(received: number): boolean {
    return (
      Number.isSafeInteger(received) &&
      received >= this.#window.peerAck &&
      received <= this.#sent &&
      !this.#disposed
    );
  }

  /** Ends the channel: no more sends, and a send waiting for room fails. */
  dispose(): void {
    this.#disposed = true;
    this.detach();
    const waiting = this.#waiting;
    this.#waiting = [];
    for (const waiter of waiting) {
      waiter.fail(new SessionChannelClosed());
    }
  }

  /**
   * Sends a handshake frame (`hello` or `welcome`), MAC'd with `sid`: `-`
   * for a `hello`, the `hello`'s nonce for a `welcome`.
   */
  async handshake(message: FrameMessage, sid = HELLO_SID): Promise<void> {
    const line = await encodeTextFrame(message, {
      sid,
      dir: this.role,
      seq: 0,
      ack: 0,
      key: this.#options.keys[0],
      mac: this.#options.mac,
    });
    const bytes = utf8(line);
    const sent = this.#chain.then(() => {
      const transport = this.#transport;
      if (transport === undefined) {
        throw new Error("The session's channel is detached");
      }
      return transport(bytes);
    });
    this.#chain = sent.catch(() => {});
    await sent;
  }

  /**
   * Sends one message in the session: sequenced unless it is a bare `ack`.
   * A sequenced frame enters the outbox, waiting for room there first, and
   * goes to the transport when one is attached; detached, it resolves once
   * held, for the next {@link attach} to send. Rejects when the transport
   * refuses it (the frame stays in the outbox) or the channel is disposed.
   */
  async send(message: FrameMessage): Promise<void> {
    const sid = this.#sid;
    if (sid === undefined) {
      throw new Error("A session message before the handshake");
    }
    if (this.#disposed) {
      throw new SessionChannelClosed();
    }
    if (message.op === "ack") {
      await this.#bareAck(sid);
      return;
    }
    const seq = ++this.#sent;
    // Encoded inside the chain, so `ack` is the latest at the moment it goes.
    const sent = this.#chain.then(async () => {
      const ack = this.#window.delivered;
      const bytes = utf8(
        await encodeTextFrame(message, {
          sid,
          dir: this.role,
          seq,
          ack,
          key: this.#options.keys[0],
          mac: this.#options.mac,
        }),
      );
      await this.#room(bytes.byteLength);
      this.#outbox.push({ seq, bytes });
      this.#held += bytes.byteLength;
      const transport = this.#transport;
      if (transport === undefined) {
        return;
      }
      if (ack > this.#ackSent) {
        this.#ackSent = ack;
      }
      await transport(bytes);
    });
    this.#chain = sent.catch(() => {});
    await sent;
  }

  /**
   * Sends a bare `ack` at once, outside the send chain: a send waiting for
   * room holds the chain, and the peer may be waiting for this very
   * acknowledgement to make room of its own. It occupies no place in the
   * sequence and only ever moves the peer's view forward, so its order
   * among the other frames does not matter.
   */
  async #bareAck(sid: string): Promise<void> {
    const transport = this.#transport;
    if (transport === undefined) {
      return;
    }
    const ack = this.#window.delivered;
    const bytes = utf8(
      await encodeTextFrame(
        { op: "ack" },
        {
          sid,
          dir: this.role,
          seq: 0,
          ack,
          key: this.#options.keys[0],
          mac: this.#options.mac,
        },
      ),
    );
    if (ack > this.#ackSent) {
      this.#ackSent = ack;
    }
    await transport(bytes);
  }

  /** Waits until the outbox has room for `size` bytes, or is empty. */
  async #room(size: number): Promise<void> {
    while (this.#held > 0 && this.#held + size > this.#limit) {
      if (this.#disposed) {
        throw new SessionChannelClosed();
      }
      this.#options.onFull?.();
      if (this.#disposed) {
        throw new SessionChannelClosed();
      }
      await new Promise<void>((wake, fail) => {
        this.#waiting.push({ wake, fail });
      });
    }
    if (this.#disposed) {
      throw new SessionChannelClosed();
    }
  }

  /** Drops this side's frames up to `ack` from the outbox, and wakes waiting sends. */
  #acknowledge(ack: number): void {
    if (ack > this.#window.peerAck) {
      this.#window.peerAck = ack;
    }
    const outbox = this.#outbox;
    let head = this.#head;
    while (head < outbox.length) {
      const entry = outbox[head]!;
      if (entry.seq > ack) {
        break;
      }
      this.#held -= entry.bytes.byteLength;
      head += 1;
    }
    if (head === outbox.length) {
      this.#outbox = [];
      this.#head = 0;
    } else if (head > 1024 && head * 2 > outbox.length) {
      this.#outbox = outbox.slice(head);
      this.#head = 0;
    } else {
      this.#head = head;
    }
    if (this.#waiting.length > 0) {
      const waiting = this.#waiting;
      this.#waiting = [];
      for (const waiter of waiting) {
        waiter.wake();
      }
    }
  }

  /** Sends a bare `ack` after the delay, unless a frame carries it first. */
  #scheduleAck(): void {
    if (
      this.#ackDelay < 0 ||
      this.#ackTimer !== undefined ||
      this.#transport === undefined ||
      this.#disposed
    ) {
      return;
    }
    this.#ackTimer = setTimeout(() => {
      this.#ackTimer = undefined;
      if (
        this.#transport !== undefined &&
        !this.#disposed &&
        this.#window.delivered > this.#ackSent
      ) {
        void this.send({ op: "ack" }).catch(() => {});
      }
    }, this.#ackDelay);
  }

  /**
   * Verifies a handshake frame from the peer under `sid` (`-` for a
   * `hello`, the `hello`'s nonce for a `welcome`). The message, or a reason.
   */
  async receiveHandshake(
    frame: Uint8Array,
    sid: string,
  ): Promise<
    | {
        /** Verified. */
        ok: true;
        /** The message. */
        message: FrameMessage;
      }
    | {
        /** Refused. */
        ok: false;
        /** What is wrong, safe to log. */
        detail: string;
      }
  > {
    const decoded = await decodeTextFrame(frameText(frame), {
      keys: this.#options.keys,
      sid,
      dir: this.peer,
      maxBytes: this.#options.maxFrameBytes ?? SESSION_MAX_FRAME_BYTES,
      mac: this.#options.mac,
    });
    if (!decoded.ok) {
      return { ok: false, detail: decoded.detail };
    }
    if (decoded.frame.seq !== 0) {
      return { ok: false, detail: "A handshake frame is unsequenced" };
    }
    return { ok: true, message: decoded.frame.message };
  }

  /** Verifies and orders one frame from the peer. */
  async receive(frame: Uint8Array): Promise<SessionReceipt> {
    const sid = this.#sid;
    if (sid === undefined) {
      return {
        kind: "fatal",
        code: "VALIDATION",
        detail: "A session frame before the handshake",
      };
    }
    const decoded = await decodeTextFrame(frameText(frame), {
      keys: this.#options.keys,
      sid,
      dir: this.peer,
      maxBytes: this.#options.maxFrameBytes ?? SESSION_MAX_FRAME_BYTES,
      mac: this.#options.mac,
    });
    if (!decoded.ok) {
      return {
        kind: "fatal",
        code:
          decoded.reason === "mac"
            ? "SIGNATURE_INVALID"
            : decoded.reason === "too-large"
              ? "FRAME_TOO_LARGE"
              : "VALIDATION",
        detail: decoded.detail,
      };
    }
    const verdict = this.#window.admit(decoded.frame, this.#sent);
    switch (verdict.verdict) {
      case "duplicate":
        return { kind: "drop" };
      case "gap":
        return {
          kind: "fatal",
          code: "SEQUENCE_GAP",
          detail: `Frame ${verdict.expected} was due and ${verdict.received} came`,
        };
      case "ack-ahead":
        return {
          kind: "fatal",
          code: "VALIDATION",
          detail: `The peer acknowledges frame ${verdict.received}, and only ${verdict.sent} were sent`,
        };
      default:
        if (verdict.acked > 0) {
          this.#acknowledge(this.#window.peerAck);
        }
        if (verdict.verdict === "deliver") {
          this.#scheduleAck();
        }
        return decoded.frame.message.op === "ack"
          ? { kind: "drop" }
          : { kind: "message", message: decoded.frame.message };
    }
  }
}
