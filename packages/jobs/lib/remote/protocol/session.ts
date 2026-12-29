/**
 * One side of a session's frame channel: what both the gateway and the
 * executor do with each frame once a session transport hands it over, in
 * either encoding (text lines, or binary frames on `tcp`).
 *
 * - **Sending** numbers each sequenced frame (`seq` from 1), carries the
 *   last `seq` delivered from the peer as `ack`, MACs it under the session
 *   id and this side's role (or seals it, on a sealed binary session), and
 *   hands it to the transport in order: sends are chained, so `seq` order
 *   is send order even when callers do not wait for each other.
 * - **Receiving** verifies the MAC (or opens the seal) under the session id
 *   and the **peer's** role, then the order (`TextFrameWindow`): a duplicate
 *   is dropped, a gap or an acknowledgement of a frame never sent ends the
 *   session. A binary frame's packet number must also rise on every frame.
 *
 * The handshake frames (`hello`, `welcome`) are MAC'd before the session id
 * exists: `hello` with `-`, `welcome` with the `hello`'s nonce. The side
 * that verified a `hello` signs everything after with the key that verified
 * it ({@link SessionChannel.useKey}), so a peer still on an older key of a
 * rotation can read the answer.
 *
 * **The reliability layer.** Every sequenced frame is kept in an **outbox**
 * until the peer acknowledges it, so a session whose channel drops can be
 * resumed on another: {@link SessionChannel.detach} keeps sending into the
 * outbox only, and {@link SessionChannel.attach} drops what the peer says it
 * received and replays the rest in order, before anything new. A text frame
 * is kept as the exact line sent and replayed byte for byte. A binary frame
 * is kept as its checked payload and built again for each transmission,
 * under the next packet number and the latest `ack`: its packet number is
 * the AES-GCM nonce of a sealed session, so it must never repeat, and it
 * must rise in the order frames reach the wire, where the peer checks it. So
 * every binary frame, a bare `ack` and a replay included, takes its packet
 * number in one queue that encodes and hands over one frame at a time. The
 * counter belongs to the channel, which outlives each connection, so it
 * never restarts within a session.
 *
 * The outbox is bounded (`outboxBytes`): a send waits while it is full, so a
 * peer that stops acknowledging slows its sender rather than growing it; a
 * single frame larger than the bound is let through only into an empty
 * outbox. A side that has delivered a frame and sends nothing within
 * `ackDelayMs` sends a bare `ack`. Internal; browser-safe.
 */

import type { AesGcm } from "../aead";
import type { HmacSha256 } from "../mac";
import type { BinaryFramePayload, SessionCiphers } from "./binary";
import type { FrameMessage, FrameRole } from "./frame";
import { ConfigError } from "../../shared/errors";
import { utf8 } from "../mac";
import {
  BINARY_HEADER_BYTES,
  BINARY_MAC_BYTES,
  binaryFrameBytes,
  binaryFramePayload,
  decodeBinaryFrame,
  encodeBinaryPayload,
  FLAG_HANDSHAKE,
  sessionCiphers,
} from "./binary";
import { decodeTextFrame, encodeTextFrame, HELLO_SID } from "./frame";
import { TextFrameWindow } from "./sequence";

/** The largest frame a session takes by default, in UTF-8 bytes: 16 MiB. */
export const SESSION_MAX_FRAME_BYTES = 16 * 1024 * 1024;

/** The outbox bound by default, in bytes: 4 MiB. */
export const SESSION_OUTBOX_BYTES = 4 * 1024 * 1024;

/** How long a side waits for a frame of its own to carry an acknowledgement before it sends a bare `ack`, by default, in ms. */
export const SESSION_ACK_DELAY_MS = 50;

/**
 * How many bytes a frame carrying `message` takes, its header included: a
 * text frame's magic, `seq`, `ack` and MAC, about 70 bytes, are counted as
 * 96, as is a binary frame's 48-byte header and 32-byte tag.
 */
export function messageFrameBytes(message: object): number {
  return (
    new TextEncoder().encode(JSON.stringify(message)).byteLength +
    Math.max(96, BINARY_HEADER_BYTES + BINARY_MAC_BYTES)
  );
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
  /** The secret's keys as UTF-8 bytes: the first signs (see {@link SessionChannel.useKey}), any verifies. */
  keys: readonly Uint8Array[];
  /** The MAC implementation. */
  mac: HmacSha256;
  /** Hands one frame to the transport. Rejects when the channel is gone. */
  send: (frame: Uint8Array) => Promise<void>;
  /** The longest frame accepted, in bytes. Default {@link SESSION_MAX_FRAME_BYTES}. */
  maxFrameBytes?: number;
  /** `"text"` lines (the default) or `"binary"` frames. */
  encoding?: "text" | "binary";
  /** The AES-256-GCM implementation, for a sealed binary session. Default WebCrypto. */
  aesGcm?: AesGcm;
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
  /** The bytes it takes on the wire, counted against the outbox bound. */
  readonly size: number;
  /** A text frame: the line exactly as sent, for a replay byte for byte. */
  readonly bytes?: Uint8Array;
  /** A binary frame: its payload, built again under a new packet number on a replay. */
  readonly frame?: BinaryFramePayload;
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

/** A decoded frame from the peer, or why it was refused. */
type Decoded =
  | {
      ok: true;
      seq: number;
      ack: number;
      message: FrameMessage;
      keyIndex: number;
    }
  | { ok: false; reason: string; detail: string };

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
  /** The frame encoding. */
  readonly #binary: boolean;
  /** Which of the keys signs: the first, or the one that verified the peer's `hello`. */
  #keyIndex = 0;
  /** The next packet number this side sends (binary), for the channel's whole life. */
  #pn = 0;
  /** The last packet number received from the peer (binary); `-1` before any. */
  #peerPn = -1;
  /** A sealed session's ciphers, from {@link begin}. */
  #ciphers: SessionCiphers | undefined;
  /** What has been delivered from the peer, and what it has acknowledged. */
  readonly #window = new TextFrameWindow();
  /** The send chain: each sequenced frame goes out after the one before it. */
  #chain: Promise<void> = Promise.resolve();
  /** The wire queue (binary): packet numbers are taken here, in the order frames go out. */
  #wire: Promise<void> = Promise.resolve();
  /** The construction options. */
  readonly #options: SessionChannelOptions;
  /** Where frames go now; `undefined` while detached. */
  #transport: ((frame: Uint8Array) => Promise<void>) | undefined;
  /** The channel an {@link attach} will take when the send chain reaches it; a detach cancels it. */
  #attaching: ((frame: Uint8Array) => Promise<void>) | undefined;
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
    this.#binary = options.encoding === "binary";
    this.#transport = options.send;
    this.#limit = options.outboxBytes ?? SESSION_OUTBOX_BYTES;
    this.#ackDelay = options.ackDelayMs ?? SESSION_ACK_DELAY_MS;
  }

  /** Whether frames after the handshake are sealed. */
  get sealed(): boolean {
    return this.#ciphers !== undefined;
  }

  /**
   * Signs with the key at `index` from now on: the executor's side calls it
   * with the index of the key that verified the `hello`, before it answers.
   */
  useKey(index: number): void {
    if (
      !Number.isInteger(index) ||
      index < 0 ||
      index >= this.#options.keys.length
    ) {
      throw new ConfigError("useKey(): not the index of one of the keys", {
        index,
      });
    }
    this.#keyIndex = index;
  }

  /** The key this side signs with. */
  get #key(): Uint8Array {
    return this.#options.keys[this.#keyIndex];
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

  /**
   * Whether frames go to a transport, rather than only to the outbox: now,
   * or once an {@link attach} still in the send chain takes its channel.
   */
  get attached(): boolean {
    return this.#transport !== undefined || this.#attaching !== undefined;
  }

  /**
   * Sets the session id, once the handshake is done, and with `seal` derives
   * the session's direction keys from the signing key: binary frames only.
   */
  async begin(sid: string, seal = false): Promise<void> {
    if (seal) {
      if (!this.#binary) {
        throw new ConfigError("Only binary frames are sealed");
      }
      this.#ciphers = await sessionCiphers(this.#key, sid, this.role, {
        mac: this.#options.mac,
        ...(this.#options.aesGcm === undefined
          ? {}
          : { aesGcm: this.#options.aesGcm }),
      });
    }
    this.#sid = sid;
  }

  /**
   * Stops handing frames to the transport: the channel dropped. Sends go on
   * into the outbox, to be replayed by {@link attach}.
   */
  detach(): void {
    this.#transport = undefined;
    this.#attaching = undefined;
    clearTimeout(this.#ackTimer);
    this.#ackTimer = undefined;
  }

  /**
   * Carries the session on a new channel, once a resume is agreed:
   * `received` is the last `seq` of this side's the peer says it has. What
   * it has leaves the outbox; the rest is sent again, in order, ahead of
   * anything sent from now on: a text frame byte for byte, a binary frame
   * built again under the next packet number.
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
    // The channel is taken in the send chain, not now: a send queued before
    // this call reads the transport when its turn comes, and would otherwise
    // put its frame on the new channel ahead of the handshake frame and the
    // replay. Detached until then, it only joins the outbox, and the replay
    // below sends it once, in order.
    this.#transport = undefined;
    this.#attaching = send;
    const sent = this.#chain.then(async () => {
      if (this.#attaching !== send) {
        // Detached, or attached elsewhere, before its turn came.
        return;
      }
      this.#attaching = undefined;
      this.#transport = send;
      try {
        await this.#replay(send, first);
      } catch (error) {
        // As in send(): a frame that did not go out must not be followed by
        // later ones on the same channel, so it waits for the next resume.
        if (this.#transport === send) {
          this.detach();
        }
        throw error;
      }
    });
    this.#chain = sent.then(
      () => {
        if (
          this.#transport === send &&
          this.#window.delivered > this.#ackSent
        ) {
          this.#scheduleAck();
        }
      },
      () => {},
    );
  }

  /** Sends `first`, then every frame the peer lacks, on `send`; stops if the channel changes. */
  async #replay(
    send: (frame: Uint8Array) => Promise<void>,
    first:
      | {
          readonly message: FrameMessage;
          readonly sid: string;
        }
      | undefined,
  ): Promise<void> {
    if (first !== undefined) {
      await (this.#binary
        ? this.#transmit(
            send,
            binaryFramePayload(first.message, 0, first.sid),
            0,
            first.sid,
          )
        : send(await this.#text(first.message, first.sid, 0, 0)));
    }
    // Read when the chain reaches it, so a frame a send was still
    // encoding when attach() ran is replayed once, not twice or never.
    const sid = this.#sid!;
    for (const entry of this.#outbox.slice(this.#head)) {
      if (this.#transport !== send) {
        return;
      }
      await (entry.frame === undefined
        ? send(entry.bytes!)
        : this.#transmit(send, entry.frame, entry.seq, sid));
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
    const sent = this.#chain.then(async () => {
      const transport = this.#transport;
      if (transport === undefined) {
        throw new Error("The session's channel is detached");
      }
      if (this.#binary) {
        await this.#transmit(
          transport,
          binaryFramePayload(message, 0, sid),
          0,
          sid,
        );
        return;
      }
      await transport(await this.#text(message, sid, 0, 0));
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
    const sent = this.#chain.then(async () => {
      let entry: OutboxEntry;
      let ack = 0;
      if (this.#binary) {
        // Checked and serialised once; the header, `ack` and tag are made
        // on the wire, for each transmission.
        const frame = binaryFramePayload(message, seq, sid);
        entry = {
          seq,
          size: binaryFrameBytes(frame.payload, this.#ciphers !== undefined),
          frame,
        };
      } else {
        // Encoded inside the chain, so `ack` is the latest at the moment it goes.
        ack = this.#window.delivered;
        const bytes = await this.#text(message, sid, seq, ack);
        entry = { seq, size: bytes.byteLength, bytes };
      }
      await this.#room(entry.size);
      this.#outbox.push(entry);
      this.#held += entry.size;
      const transport = this.#transport;
      if (transport === undefined) {
        return;
      }
      try {
        if (entry.frame === undefined) {
          if (ack > this.#ackSent) {
            this.#ackSent = ack;
          }
          await transport(entry.bytes!);
        } else {
          await this.#transmit(transport, entry.frame, seq, sid);
        }
      } catch (error) {
        // The frame is in the outbox, but its seq is spent: a later frame on
        // this transport would reach the peer past a gap, which it ends with
        // SEQUENCE_GAP. So nothing more goes on it; the frames wait in the
        // outbox for a resume to replay them, in order.
        if (this.#transport === transport) {
          this.detach();
        }
        throw error;
      }
    });
    this.#chain = sent.catch(() => {});
    await sent;
  }

  /** One message as a text frame's line, MAC'd with this side's key. */
  async #text(
    message: FrameMessage,
    sid: string,
    seq: number,
    ack: number,
  ): Promise<Uint8Array> {
    return utf8(
      await encodeTextFrame(message, {
        sid,
        dir: this.role,
        seq,
        ack,
        key: this.#key,
        mac: this.#options.mac,
      }),
    );
  }

  /**
   * Builds one binary frame around `frame` and hands it to `send`, in the
   * wire queue: the packet number is taken there, and `ack` read there, so
   * both rise in the order frames reach the transport. A handshake frame is
   * MAC'd with `ack` 0; every other frame is sealed on a sealed session.
   */
  #transmit(
    send: (frame: Uint8Array) => Promise<void>,
    frame: BinaryFramePayload,
    seq: number,
    sid: string,
  ): Promise<void> {
    const handshake = (frame.flags & FLAG_HANDSHAKE) !== 0;
    const sent = this.#wire.then(async () => {
      const ack = handshake ? 0 : this.#window.delivered;
      const cipher = handshake ? undefined : this.#ciphers?.send;
      const bytes = await encodeBinaryPayload(
        frame.payload,
        frame.flags,
        { pn: this.#pn++, seq, ack },
        {
          sid,
          dir: this.role,
          key: this.#key,
          mac: this.#options.mac,
          ...(cipher === undefined ? {} : { cipher }),
        },
      );
      if (ack > this.#ackSent) {
        this.#ackSent = ack;
      }
      await send(bytes);
    });
    this.#wire = sent.catch(() => {});
    return sent;
  }

  /**
   * Sends a bare `ack` at once, outside the send chain: a send waiting for
   * room holds the chain, and the peer may be waiting for this very
   * acknowledgement to make room of its own. It occupies no place in the
   * sequence and only ever moves the peer's view forward, so its order
   * among the other frames does not matter. A binary one still takes its
   * packet number in the wire queue, which never waits for room.
   */
  async #bareAck(sid: string): Promise<void> {
    const transport = this.#transport;
    if (transport === undefined) {
      return;
    }
    if (this.#binary) {
      await this.#transmit(
        transport,
        binaryFramePayload({ op: "ack" }, 0, sid),
        0,
        sid,
      );
      return;
    }
    const ack = this.#window.delivered;
    const bytes = await this.#text({ op: "ack" }, sid, 0, ack);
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
      this.#held -= entry.size;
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

  /** Decodes one frame from the peer in this channel's encoding. */
  async #decode(
    frame: Uint8Array,
    sid: string,
    sealed: boolean,
  ): Promise<Decoded> {
    const maxBytes = this.#options.maxFrameBytes ?? SESSION_MAX_FRAME_BYTES;
    if (this.#binary) {
      const decoded = await decodeBinaryFrame(frame, {
        keys: this.#options.keys,
        sid,
        dir: this.peer,
        maxBytes,
        mac: this.#options.mac,
        ...(sealed && this.#ciphers !== undefined
          ? { cipher: this.#ciphers.receive }
          : {}),
      });
      if (!decoded.ok) {
        return decoded;
      }
      const { pn } = decoded.frame;
      if (pn <= this.#peerPn) {
        return {
          ok: false,
          reason: "replayed",
          detail: `Packet number ${pn} after ${this.#peerPn}: replayed or reordered`,
        };
      }
      this.#peerPn = pn;
      return { ok: true, ...decoded.frame };
    }
    const decoded = await decodeTextFrame(frameText(frame), {
      keys: this.#options.keys,
      sid,
      dir: this.peer,
      maxBytes,
      mac: this.#options.mac,
    });
    return decoded.ok ? { ok: true, ...decoded.frame } : decoded;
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
        /** Which key verified it: what {@link useKey} takes. */
        keyIndex: number;
      }
    | {
        /** Refused. */
        ok: false;
        /** What is wrong, safe to log. */
        detail: string;
      }
  > {
    const decoded = await this.#decode(frame, sid, false);
    if (!decoded.ok) {
      return { ok: false, detail: decoded.detail };
    }
    if (decoded.seq !== 0) {
      return { ok: false, detail: "A handshake frame is unsequenced" };
    }
    return {
      ok: true,
      message: decoded.message,
      keyIndex: decoded.keyIndex,
    };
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
    const decoded = await this.#decode(frame, sid, true);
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
    const verdict = this.#window.admit(decoded, this.#sent);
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
        return decoded.message.op === "ack"
          ? { kind: "drop" }
          : { kind: "message", message: decoded.message };
    }
  }
}
