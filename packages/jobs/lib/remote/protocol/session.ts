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
 * `ackDelayMs` sends a bare `ack`.
 *
 * **On a datagram transport** (`datagram`, the `udp` binding), where
 * datagrams are lost, reordered and repeated, the same outbox carries the
 * reliability a stream would give:
 *
 * - a message too large for one datagram is cut into **fragments** before
 *   sealing, each its own frame and its own `seq`, with `fragIndex` and
 *   `fragCount`, so every fragment is authenticated alone;
 * - the receiver keeps fragments that arrive early (up to
 *   {@link DATAGRAM_RECEIVE_AHEAD} past the last one in order), delivers
 *   messages in `seq` order, and acknowledges with `ack` and a 64-bit
 *   selective acknowledgement (`sack`: bit `i` set when `ack + 1 + i` is
 *   held) on every frame it sends;
 * - the sender keeps at most a **window** of fragments in flight (halved on
 *   a loss, grown by one a round trip, up to the link's window) and sends a
 *   fragment neither acknowledged nor selectively acknowledged again after
 *   the **retransmission timeout** ({@link RetransmitTimer}), each time
 *   under a new packet number; after {@link MAX_RETRANSMITS} the session is
 *   given up;
 * - packet numbers pass a replay window ({@link PacketWindow}) instead of
 *   rising strictly, and a datagram that does not open is dropped silently;
 * - `heartbeat`, `ping`, `pong` and `progress` go unsequenced when they fit
 *   in one datagram, never sent again;
 * - the `hello` is padded to {@link HELLO_DATAGRAM_BYTES} and sent again at
 *   1, 2 and 4 s until a `welcome` verifies, and a `welcome` is no larger
 *   than the `hello` it answers.
 *
 * Internal; browser-safe.
 */

import type { AesGcm } from "../aead";
import type { HmacSha256 } from "../mac";
import type {
  BinaryFrameHeader,
  BinaryFramePayload,
  SessionCiphers,
} from "./binary";
import type { DatagramLink } from "./datagram";
import type { FrameMessage, FrameOp, FrameRole } from "./frame";
import { ConfigError } from "../../shared/errors";
import { utf8 } from "../mac";
import { AEAD_TAG_BYTES } from "../aead";
import {
  BINARY_HEADER_BYTES,
  BINARY_MAC_BYTES,
  binaryFrameBytes,
  binaryFramePayload,
  decodeBinaryFrame,
  encodeBinaryPayload,
  FLAG_HANDSHAKE,
  FLAG_RESET,
  FLAG_SEQUENCED,
  openBinaryFrame,
  readBinaryMessage,
  sessionCiphers,
} from "./binary";
import {
  DATAGRAM_BYTES_MAX,
  DATAGRAM_RECEIVE_AHEAD,
  DATAGRAM_UNSEQUENCED_OPS,
  HELLO_DATAGRAM_BYTES,
  HELLO_RETRY_MS,
  MAX_RETRANSMITS,
  PacketWindow,
  REASSEMBLY_TIMEOUT_MS,
  RetransmitTimer,
  sameToken,
} from "./datagram";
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
      /**
       * Several verified messages, in order: act on each. Only a datagram
       * channel, where one fragment can complete messages held behind it.
       */
      kind: "messages";
      /** Them, at least two. */
      messages: FrameMessage[];
    }
  | {
      /** Nothing to act on: a duplicate, a bare `ack`, or (datagrams) one that did not open. */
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
  /**
   * The transport's datagram link, on a datagram transport: turns the
   * reliability layer on (binary frames only). See {@link SessionChannel}.
   */
  datagram?: DatagramLink;
}

/** One sequenced frame waiting for the peer's acknowledgement. */
class OutboxEntry {
  /** Its `seq`. */
  readonly seq: number;
  /** The bytes it takes on the wire, counted against the outbox bound. */
  readonly size: number;
  /** A text frame: the line exactly as sent, for a replay byte for byte. */
  readonly bytes: Uint8Array | undefined;
  /** A binary frame: its payload, built again under a new packet number on a replay. */
  readonly frame: BinaryFramePayload | undefined;
  /** A datagram fragment's index in its message. */
  readonly fragIndex: number;
  /** How many fragments its message has. */
  readonly fragCount: number;
  /** A datagram fragment: when it was last sent, or `-1` while it waits for the window. */
  sentAt = -1;
  /** How many times it has been sent again. */
  tries = 0;
  /** Whether the peer has acknowledged it selectively (`sack`), though not yet in order. */
  sacked = false;

  constructor(
    /** Its `seq`. */
    seq: number,
    /** Its bytes on the wire. */
    size: number,
    /** A text frame's line. */
    bytes: Uint8Array | undefined,
    /** A binary frame's payload. */
    frame: BinaryFramePayload | undefined,
    /** A fragment's index. */
    fragIndex = 0,
    /** Its message's fragment count. */
    fragCount = 1,
  ) {
    this.seq = seq;
    this.size = size;
    this.bytes = bytes;
    this.frame = frame;
    this.fragIndex = fragIndex;
    this.fragCount = fragCount;
  }
}

/** A fragment received ahead of the last one delivered in order. */
interface HeldFragment {
  /** Its header. */
  readonly header: BinaryFrameHeader;
  /** Its plaintext payload, copied. */
  readonly payload: Uint8Array;
}

/** A datagram channel's reliability state. */
class DatagramState {
  /** The transport's link: replaced when a resumed session moves to a new one. */
  link: DatagramLink;
  /** The peer's packet numbers seen. */
  readonly replay = new PacketWindow();
  /** Fragments held past the last delivered, by `seq`. */
  readonly ahead = new Map<number, HeldFragment>();
  /** The fragments of the message being joined, in order. */
  assembling: HeldFragment[] = [];
  /** Their payload bytes. */
  assembledBytes = 0;
  /** The fragments allowed in flight now. */
  cwnd: number;
  /** Fragments acknowledged since the window last grew. */
  grown = 0;
  /** Fragments sent and neither acknowledged nor selectively acknowledged. */
  inFlight = 0;
  /** The retransmission timeout. */
  readonly rto: RetransmitTimer;
  /** Sends of one fragment again before the session is given up. */
  readonly maxRetransmits: number;
  /** The `hello` resend intervals. */
  readonly helloRetryMs: readonly number[];
  /** How long fragments may wait past a missing one. */
  readonly reassemblyMs: number;
  /** The retransmission timer, while fragments are in flight. */
  rtxTimer: ReturnType<typeof setTimeout> | undefined;
  /** The `hello` as sent, while no `welcome` has verified, for sending again. */
  hello: Uint8Array | undefined;
  /** How many times the `hello` has been sent again. */
  helloTries = 0;
  /** The `hello` resend timer. */
  helloTimer: ReturnType<typeof setTimeout> | undefined;
  /** The timer that gives up on fragments held past a missing one. */
  gapTimer: ReturnType<typeof setTimeout> | undefined;
  /** Whether something received is not yet acknowledged on the wire. */
  ackDue = false;
  /** Datagrams dropped because they did not open, were replayed, or were not this session's. */
  dropped = 0;

  constructor(link: DatagramLink) {
    this.link = link;
    this.cwnd = link.window;
    this.rto = new RetransmitTimer(link.timing);
    this.maxRetransmits = link.timing?.maxRetransmits ?? MAX_RETRANSMITS;
    this.helloRetryMs = link.timing?.helloRetryMs ?? HELLO_RETRY_MS;
    this.reassemblyMs = link.timing?.reassemblyMs ?? REASSEMBLY_TIMEOUT_MS;
  }

  /** Stops every timer. */
  stop(): void {
    clearTimeout(this.rtxTimer);
    this.rtxTimer = undefined;
    clearTimeout(this.helloTimer);
    this.helloTimer = undefined;
    clearTimeout(this.gapTimer);
    this.gapTimer = undefined;
  }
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
  /** The reliability state, on a datagram transport. */
  readonly #dg: DatagramState | undefined;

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
    this.#dg =
      options.datagram !== undefined && this.#binary
        ? new DatagramState(options.datagram)
        : undefined;
  }

  /** Whether this channel runs the datagram reliability layer. */
  get datagram(): boolean {
    return this.#dg !== undefined;
  }

  /** Datagrams dropped without a word: not opening, replayed, or another session's. `0` on a stream. */
  get droppedDatagrams(): number {
    return this.#dg?.dropped ?? 0;
  }

  /**
   * Moves a datagram session to a new transport's link, before
   * {@link attach} resumes it there: its frames carry the new connection id.
   */
  relink(link: DatagramLink): void {
    if (this.#dg !== undefined) {
      this.#dg.link = link;
    }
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
    this.#dg?.stop();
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
  attach<TFirst extends FrameOp>(
    send: (frame: Uint8Array) => Promise<void>,
    received: number,
    first?: {
      /** A handshake message sent before the replay: the resuming `welcome`. */
      readonly message: TFirst;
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
          readonly message: FrameOp;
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
    if (this.#dg !== undefined) {
      // Datagrams: everything unacknowledged goes again, as the window lets it.
      this.#dg.inFlight = 0;
      for (let index = this.#head; index < this.#outbox.length; index++) {
        const entry = this.#outbox[index]!;
        entry.sentAt = -1;
        entry.tries = 0;
        entry.sacked = false;
      }
      this.#pump();
      return;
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
    clearTimeout(this.#dg?.gapTimer);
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
  async handshake<TMessage extends FrameOp>(
    message: TMessage,
    sid = HELLO_SID,
  ): Promise<void> {
    const sent = this.#chain.then(async () => {
      const transport = this.#transport;
      if (transport === undefined) {
        throw new Error("The session's channel is detached");
      }
      if (this.#dg !== undefined) {
        await this.#datagramHandshake(transport, message, sid);
        return;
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
   * A handshake datagram: a `hello` padded to {@link HELLO_DATAGRAM_BYTES}
   * with JSON whitespace and sent again until a `welcome` verifies, or a
   * `welcome` (or refusal) no larger than the `hello` it answers.
   */
  async #datagramHandshake(
    transport: (frame: Uint8Array) => Promise<void>,
    message: FrameOp,
    sid: string,
  ): Promise<void> {
    const dg = this.#dg!;
    const built = binaryFramePayload(message, 0, sid, true);
    const hello = message.op === "hello";
    let payload = built.payload;
    if (hello) {
      const room =
        HELLO_DATAGRAM_BYTES - BINARY_HEADER_BYTES - BINARY_MAC_BYTES;
      if (payload.length > room) {
        throw new ConfigError(
          `The hello is ${payload.length} bytes, and a datagram's hello carries at most ${room}`,
        );
      }
      const padded = new Uint8Array(room).fill(0x20);
      padded.set(payload, 0);
      payload = padded;
    }
    const sent = this.#wire.then(async () => {
      const bytes = await encodeBinaryPayload(
        payload,
        built.flags,
        { pn: this.#pn++, seq: 0, ack: 0, connId: dg.link.connId },
        { sid, dir: this.role, key: this.#key, mac: this.#options.mac },
      );
      const limit = Math.min(
        dg.link.maxDatagramBytes,
        dg.link.helloBytes ?? dg.link.maxDatagramBytes,
      );
      if (!hello && bytes.length > limit) {
        throw new ConfigError(
          `The ${message.op} is ${bytes.length} bytes, and a datagram answering a hello may be at most ${limit}`,
        );
      }
      if (hello) {
        dg.hello = bytes;
        dg.helloTries = 0;
        this.#retryHello();
      }
      await transport(bytes);
    });
    this.#wire = sent.catch(() => {});
    await sent;
  }

  /** Sends the `hello` again after the next interval, while no `welcome` has verified. */
  #retryHello(): void {
    const dg = this.#dg!;
    clearTimeout(dg.helloTimer);
    const delay = dg.helloRetryMs[dg.helloTries];
    if (delay === undefined) {
      dg.helloTimer = undefined;
      return;
    }
    dg.helloTimer = setTimeout(() => {
      dg.helloTimer = undefined;
      const transport = this.#transport;
      const bytes = dg.hello;
      if (transport === undefined || bytes === undefined || this.#disposed) {
        return;
      }
      dg.helloTries += 1;
      // The same bytes: the same nonce, which the dialled side answers once.
      void transport(bytes).catch(() => {});
      this.#retryHello();
    }, delay);
  }

  /**
   * Sends one message in the session: sequenced unless it is a bare `ack`.
   * A sequenced frame enters the outbox, waiting for room there first, and
   * goes to the transport when one is attached; detached, it resolves once
   * held, for the next {@link attach} to send. Rejects when the transport
   * refuses it (the frame stays in the outbox) or the channel is disposed.
   */
  async send<TMessage extends FrameOp>(message: TMessage): Promise<void> {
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
    if (this.#dg !== undefined) {
      await this.#sendDatagram(message, sid);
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
        entry = new OutboxEntry(
          seq,
          binaryFrameBytes(frame.payload, this.#ciphers !== undefined),
          undefined,
          frame,
        );
      } else {
        // Encoded inside the chain, so `ack` is the latest at the moment it goes.
        ack = this.#window.delivered;
        const bytes = await this.#text(message, sid, seq, ack);
        entry = new OutboxEntry(seq, bytes.byteLength, bytes, undefined);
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

  /**
   * Sends one message on a datagram channel: unsequenced when it may be and
   * fits in one datagram, else as fragments, each its own `seq`, into the
   * outbox and out as the window lets them.
   */
  async #sendDatagram(message: FrameOp, sid: string): Promise<void> {
    const dg = this.#dg!;
    const sealed = this.#ciphers !== undefined;
    const room =
      dg.link.maxDatagramBytes -
      BINARY_HEADER_BYTES -
      (sealed ? AEAD_TAG_BYTES : BINARY_MAC_BYTES);
    if (DATAGRAM_UNSEQUENCED_OPS.has(message.op)) {
      const bare = binaryFramePayload(message, 0, sid, true);
      if (bare.payload.length <= room) {
        const transport = this.#transport;
        if (transport !== undefined) {
          await this.#transmit(transport, bare, 0, sid);
        }
        return;
      }
    }
    // Checked as a sequenced frame; the bytes are cut, and the flags kept.
    const whole = binaryFramePayload(message, this.#sent + 1, sid, true);
    const bytes = whole.payload;
    if (bytes.length > dg.link.maxMessageBytes) {
      throw new ConfigError(
        `A message of ${bytes.length} bytes, and this datagram session carries at most ${dg.link.maxMessageBytes}`,
      );
    }
    const count = Math.max(1, Math.ceil(bytes.length / room));
    const first = this.#sent + 1;
    this.#sent += count;
    const sent = this.#chain.then(async () => {
      for (let index = 0; index < count; index++) {
        const payload = bytes.subarray(index * room, (index + 1) * room);
        const entry = new OutboxEntry(
          first + index,
          binaryFrameBytes(payload, sealed),
          undefined,
          { payload, flags: whole.flags },
          index,
          count,
        );
        await this.#room(entry.size);
        this.#outbox.push(entry);
        this.#held += entry.size;
      }
      this.#pump();
    });
    this.#chain = sent.catch(() => {});
    await sent;
  }

  /** The outbox entry of `seq`, when it is still there (datagram `seq`s are consecutive in it). */
  #entryOf(seq: number): OutboxEntry | undefined {
    const head = this.#outbox[this.#head];
    if (head === undefined || seq < head.seq) {
      return undefined;
    }
    return this.#outbox[this.#head + (seq - head.seq)];
  }

  /** Sends what waits for the window, oldest first, while the window has room. */
  #pump(): void {
    const dg = this.#dg!;
    const transport = this.#transport;
    const sid = this.#sid;
    if (transport === undefined || sid === undefined || this.#disposed) {
      return;
    }
    const now = Date.now();
    for (
      let index = this.#head;
      index < this.#outbox.length && dg.inFlight < dg.cwnd;
      index++
    ) {
      const entry = this.#outbox[index]!;
      if (entry.sentAt >= 0) {
        continue;
      }
      entry.sentAt = now;
      dg.inFlight += 1;
      this.#transmit(transport, entry.frame!, entry.seq, sid, entry).catch(
        () => {
          // The link is gone: the frame waits in the outbox for a resume.
          if (this.#transport === transport) {
            this.detach();
          }
        },
      );
    }
    this.#armRetransmit();
  }

  /** Arms the retransmission timer for the oldest fragment in flight. */
  #armRetransmit(): void {
    const dg = this.#dg!;
    if (dg.rtxTimer !== undefined || dg.inFlight === 0) {
      return;
    }
    let oldest = -1;
    for (let index = this.#head; index < this.#outbox.length; index++) {
      const entry = this.#outbox[index]!;
      if (entry.sentAt < 0) {
        break;
      }
      if (!entry.sacked && (oldest < 0 || entry.sentAt < oldest)) {
        oldest = entry.sentAt;
      }
    }
    if (oldest < 0) {
      return;
    }
    const wait = Math.max(1, oldest + dg.rto.rto - Date.now());
    dg.rtxTimer = setTimeout(() => {
      dg.rtxTimer = undefined;
      this.#retransmit();
    }, wait);
  }

  /** Sends again every fragment in flight whose timeout has passed; gives up after {@link MAX_RETRANSMITS}. */
  #retransmit(): void {
    const dg = this.#dg!;
    const transport = this.#transport;
    const sid = this.#sid;
    if (transport === undefined || sid === undefined || this.#disposed) {
      return;
    }
    const now = Date.now();
    const rto = dg.rto.rto;
    let lost = false;
    for (let index = this.#head; index < this.#outbox.length; index++) {
      const entry = this.#outbox[index]!;
      if (entry.sentAt < 0) {
        break;
      }
      if (entry.sacked || now - entry.sentAt < rto) {
        continue;
      }
      if (entry.tries >= dg.maxRetransmits) {
        this.detach();
        dg.link.fail(
          `frame ${entry.seq} was sent ${dg.maxRetransmits + 1} times and never acknowledged`,
        );
        return;
      }
      entry.tries += 1;
      entry.sentAt = now;
      lost = true;
      this.#transmit(transport, entry.frame!, entry.seq, sid, entry).catch(
        () => {
          if (this.#transport === transport) {
            this.detach();
          }
        },
      );
    }
    if (lost) {
      // Multiplicative decrease, and the timeout doubled until a new sample.
      dg.cwnd = Math.max(1, dg.cwnd >> 1);
      dg.grown = 0;
      dg.rto.backOff();
    }
    this.#armRetransmit();
  }

  /**
   * Takes the peer's `ack` and `sack` from a datagram: what is acknowledged
   * leaves the outbox or stops being sent again, a fragment acknowledged on
   * its first sending measures the round trip, and the window grows.
   */
  #datagramAck(ack: number, sackHigh: number, sackLow: number): void {
    const dg = this.#dg!;
    const now = Date.now();
    let acked = 0;
    let rtt = -1;
    if (ack > this.#window.peerAck) {
      for (let index = this.#head; index < this.#outbox.length; index++) {
        const entry = this.#outbox[index]!;
        if (entry.seq > ack) {
          break;
        }
        if (entry.sentAt >= 0 && !entry.sacked) {
          dg.inFlight -= 1;
          acked += 1;
          if (entry.tries === 0) {
            rtt = now - entry.sentAt;
          }
        }
      }
      this.#acknowledge(ack);
    }
    if ((sackHigh | sackLow) !== 0) {
      for (let bit = 0; bit < 64; bit++) {
        const set =
          bit < 32 ? (sackLow >>> bit) & 1 : (sackHigh >>> (bit - 32)) & 1;
        if (set === 0) {
          continue;
        }
        const entry = this.#entryOf(ack + 1 + bit);
        if (entry === undefined || entry.sacked || entry.sentAt < 0) {
          continue;
        }
        entry.sacked = true;
        dg.inFlight -= 1;
        acked += 1;
        if (entry.tries === 0) {
          rtt = now - entry.sentAt;
        }
      }
    }
    if (acked === 0) {
      return;
    }
    if (rtt >= 0) {
      dg.rto.sample(rtt);
    }
    // Additive increase: one more fragment a window's worth of acknowledgements.
    dg.grown += acked;
    if (dg.grown >= dg.cwnd && dg.cwnd < dg.link.window) {
      dg.grown = 0;
      dg.cwnd += 1;
    }
    clearTimeout(dg.rtxTimer);
    dg.rtxTimer = undefined;
    this.#pump();
  }

  /** The selective acknowledgement of what is held past the last delivered: bit `i` for `delivered + 1 + i`. */
  #sack(): { high: number; low: number } {
    const dg = this.#dg!;
    let high = 0;
    let low = 0;
    if (dg.ahead.size > 0) {
      const base = this.#window.delivered + 1;
      for (let bit = 0; bit < 64; bit++) {
        if (dg.ahead.has(base + bit)) {
          if (bit < 32) {
            low |= 1 << bit;
          } else {
            high |= 1 << (bit - 32);
          }
        }
      }
    }
    return { high: high >>> 0, low: low >>> 0 };
  }

  /** One message as a text frame's line, MAC'd with this side's key. */
  async #text<TMessage extends FrameOp>(
    message: TMessage,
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
    fragment?: OutboxEntry,
  ): Promise<void> {
    const handshake = (frame.flags & FLAG_HANDSHAKE) !== 0;
    const sent = this.#wire.then(async () => {
      const ack = handshake ? 0 : this.#window.delivered;
      const cipher = handshake ? undefined : this.#ciphers?.send;
      const dg = this.#dg;
      let fields: Parameters<typeof encodeBinaryPayload>[2];
      if (dg === undefined) {
        fields = { pn: this.#pn++, seq, ack };
      } else {
        const sack = handshake ? { high: 0, low: 0 } : this.#sack();
        fields = {
          pn: this.#pn++,
          seq,
          ack,
          connId: dg.link.connId,
          sackHigh: sack.high,
          sackLow: sack.low,
          fragIndex: fragment?.fragIndex ?? 0,
          fragCount: fragment?.fragCount ?? 1,
        };
        if (!handshake) {
          dg.ackDue = false;
        }
      }
      const bytes = await encodeBinaryPayload(
        frame.payload,
        frame.flags,
        fields,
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
        (this.#dg === undefined
          ? this.#window.delivered > this.#ackSent
          : this.#dg.ackDue)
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
      if (this.#dg !== undefined) {
        if (!sameToken(decoded.frame.header.connId, this.#dg.link.connId)) {
          return {
            ok: false,
            reason: "context",
            detail: "A datagram of another connection",
          };
        }
        this.#dg.replay.accept(pn);
        return { ok: true, ...decoded.frame };
      }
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
    const dg = this.#dg;
    if (dg !== undefined) {
      // Answered: no more resends of the hello.
      clearTimeout(dg.helloTimer);
      dg.helloTimer = undefined;
      dg.hello = undefined;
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
    if (this.#dg !== undefined) {
      return await this.#receiveDatagram(frame, sid);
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

  /**
   * One datagram from the peer: opened (or dropped without a word), its
   * packet number through the replay window, its `ack` and `sack` taken,
   * then an unsequenced message delivered at once, or a fragment held until
   * the ones before it have come and its message is whole.
   */
  async #receiveDatagram(
    frame: Uint8Array,
    sid: string,
  ): Promise<SessionReceipt> {
    const dg = this.#dg!;
    const opened = await openBinaryFrame(frame, {
      keys: this.#options.keys,
      sid,
      dir: this.peer,
      // Whatever the peer's own bound, up to the ceiling: the two ends may differ.
      maxBytes: DATAGRAM_BYTES_MAX,
      mac: this.#options.mac,
      ...(this.#ciphers === undefined ? {} : { cipher: this.#ciphers.receive }),
    });
    if (!opened.ok) {
      // Answering would make this side an oracle: count it, say nothing.
      dg.dropped += 1;
      return { kind: "drop" };
    }
    const { header, payload } = opened.frame;
    if (
      (header.flags & (FLAG_HANDSHAKE | FLAG_RESET)) !== 0 ||
      !sameToken(header.connId, dg.link.connId) ||
      !dg.replay.accept(header.pn)
    ) {
      dg.dropped += 1;
      return { kind: "drop" };
    }
    dg.link.authentic?.(frame);
    if (header.ack > this.#sent) {
      return {
        kind: "fatal",
        code: "VALIDATION",
        detail: `The peer acknowledges frame ${header.ack}, and only ${this.#sent} were sent`,
      };
    }
    this.#datagramAck(header.ack, header.sackHigh, header.sackLow);
    if (header.seq === 0) {
      if (header.fragCount !== 1) {
        return {
          kind: "fatal",
          code: "VALIDATION",
          detail: "An unsequenced fragment",
        };
      }
      const read = readBinaryMessage(header, payload, sid, true);
      if (!read.ok) {
        return { kind: "fatal", code: "VALIDATION", detail: read.detail };
      }
      return read.message.op === "ack"
        ? { kind: "drop" }
        : { kind: "message", message: read.message };
    }
    // Sequenced: acknowledged soon, whether new or a repeat whose ack was lost.
    dg.ackDue = true;
    this.#scheduleAck();
    const delivered = this.#window.delivered;
    if (
      header.seq <= delivered ||
      dg.ahead.has(header.seq) ||
      header.seq > delivered + DATAGRAM_RECEIVE_AHEAD
    ) {
      return { kind: "drop" };
    }
    dg.ahead.set(header.seq, { header, payload: payload.slice() });
    const messages: FrameMessage[] = [];
    for (;;) {
      const next = this.#window.delivered + 1;
      const held = dg.ahead.get(next);
      if (held === undefined) {
        break;
      }
      dg.ahead.delete(next);
      this.#window.delivered = next;
      const parts = dg.assembling;
      const { fragIndex, fragCount } = held.header;
      if (
        fragIndex !== parts.length ||
        (parts.length > 0 && fragCount !== parts[0]!.header.fragCount)
      ) {
        return {
          kind: "fatal",
          code: "VALIDATION",
          detail: `Frame ${next} is fragment ${fragIndex} of ${fragCount}, out of its message's order`,
        };
      }
      parts.push(held);
      dg.assembledBytes += held.payload.length;
      if (dg.assembledBytes > dg.link.maxMessageBytes) {
        return {
          kind: "fatal",
          code: "FRAME_TOO_LARGE",
          detail: `A message over ${dg.link.maxMessageBytes} bytes`,
        };
      }
      if (parts.length < fragCount) {
        continue;
      }
      let whole = parts[0]!.payload;
      if (parts.length > 1) {
        whole = new Uint8Array(dg.assembledBytes);
        let offset = 0;
        for (const part of parts) {
          whole.set(part.payload, offset);
          offset += part.payload.length;
        }
      }
      const first = parts[0]!.header;
      dg.assembling = [];
      dg.assembledBytes = 0;
      if ((first.flags & FLAG_SEQUENCED) === 0) {
        return {
          kind: "fatal",
          code: "VALIDATION",
          detail: "A fragment without SEQUENCED",
        };
      }
      const read = readBinaryMessage(first, whole, sid, true);
      if (!read.ok) {
        return { kind: "fatal", code: "VALIDATION", detail: read.detail };
      }
      messages.push(read.message);
    }
    this.#watchGap();
    return messages.length === 0
      ? { kind: "drop" }
      : messages.length === 1
        ? { kind: "message", message: messages[0]! }
        : { kind: "messages", messages };
  }

  /** Gives the session up when fragments wait past a missing one for {@link REASSEMBLY_TIMEOUT_MS}. */
  #watchGap(): void {
    const dg = this.#dg!;
    if (dg.ahead.size === 0) {
      clearTimeout(dg.gapTimer);
      dg.gapTimer = undefined;
      return;
    }
    if (dg.gapTimer !== undefined) {
      return;
    }
    const waiting = this.#window.delivered + 1;
    dg.gapTimer = setTimeout(() => {
      dg.gapTimer = undefined;
      if (this.#disposed || dg.ahead.size === 0) {
        return;
      }
      if (this.#window.delivered >= waiting) {
        this.#watchGap();
        return;
      }
      this.detach();
      dg.link.fail(
        `frame ${waiting} was missing for ${dg.reassemblyMs} ms with later ones held`,
      );
    }, dg.reassemblyMs);
  }
}
