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
 * exists: `hello` with `-`, `welcome` with the `hello`'s nonce. There is no
 * outbox and no resumption yet: a session that drops is lost, and its
 * attempts are asked about with `status`. Internal; browser-safe.
 */

import type { HmacSha256 } from "../mac";
import type { FrameMessage, FrameRole } from "./frame";
import { utf8 } from "../mac";
import { decodeTextFrame, encodeTextFrame, HELLO_SID } from "./frame";
import { TextFrameWindow } from "./sequence";

/** The largest frame a session takes by default, in UTF-8 bytes: 16 MiB. */
export const SESSION_MAX_FRAME_BYTES = 16 * 1024 * 1024;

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

  constructor(
    /** How the channel signs, verifies and sends. */
    options: SessionChannelOptions,
  ) {
    this.#options = options;
    this.role = options.role;
    this.peer = options.role === "g" ? "e" : "g";
  }

  /** The session id, once set. */
  get sid(): string | undefined {
    return this.#sid;
  }

  /** The last `seq` delivered from the peer. */
  get delivered(): number {
    return this.#window.delivered;
  }

  /** Sets the session id, once the handshake is done. */
  begin(sid: string): void {
    this.#sid = sid;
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
    await this.#enqueue(line);
  }

  /** Sends one message in the session: sequenced unless it is a bare `ack`. */
  async send(message: FrameMessage): Promise<void> {
    const sid = this.#sid;
    if (sid === undefined) {
      throw new Error("A session message before the handshake");
    }
    const seq = message.op === "ack" ? 0 : ++this.#sent;
    // Encoded inside the chain, so `ack` is the latest at the moment it goes.
    const ready = this.#chain.then(() =>
      encodeTextFrame(message, {
        sid,
        dir: this.role,
        seq,
        ack: this.#window.delivered,
        key: this.#options.keys[0],
        mac: this.#options.mac,
      }),
    );
    const sent = ready.then((line) => this.#options.send(utf8(line)));
    this.#chain = sent.catch(() => {});
    await sent;
  }

  /** Hands a line to the transport after every frame before it. */
  async #enqueue(line: string): Promise<void> {
    const sent = this.#chain.then(() => this.#options.send(utf8(line)));
    this.#chain = sent.catch(() => {});
    await sent;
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
        return decoded.frame.message.op === "ack"
          ? { kind: "drop" }
          : { kind: "message", message: decoded.frame.message };
    }
  }
}
