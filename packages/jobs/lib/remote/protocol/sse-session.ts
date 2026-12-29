/**
 * The `sse` binding's wire rules: a session over plain HTTP/1.1, shared by
 * the worker that opens one and the executor that serves it.
 *
 * - **Open.** `POST <url>?session=open` with `accept: text/event-stream`;
 *   the body is the worker's `hello` text frame (`./frame.ts`), and the
 *   request is signed as any `POST` is, over that body. The answer is a
 *   `200` event stream: each executor frame is one event, `id: <seq>` and
 *   `data: <the frame line>`, the `welcome` first. A `hello` the executor
 *   refuses is answered with the problem instead of a stream.
 * - **Worker to executor.** `POST <url>?session=<sid>`: one or more text
 *   frames, one per line (LF), answered `204`. Signed in the envelope's body
 *   form over {@link sessionSignedBase}, which puts the `sid` under the MAC,
 *   so knowing a session's id is not enough to post a frame into it. One at
 *   a time per session, so frames never overtake each other.
 * - **Elsewhere.** A `POST` naming a session this process does not hold is
 *   answered `409 SESSION_ELSEWHERE`: the request reached another instance
 *   than the one holding the stream.
 *
 * A dropped stream is resumed by the session layer: a new open whose `hello`
 * carries `resume`. Every frame is MAC'd and sequenced as on any session.
 *
 * Internal; browser-safe.
 */

import { sessionId } from "./frame";

/** The query parameter a session request names its session with. */
export const SESSION_QUERY = "session";

/** The {@link SESSION_QUERY} value of the request that opens a session. */
export const SESSION_OPEN = "open";

/** The first line of a session `POST`'s signed base. */
export const SESSION_MAGIC = "BJ1-SESSION";

/** The UTF-8 encoder, made once. */
const encoder = new TextEncoder();

/**
 * What a session `POST` is signed over: {@link SESSION_MAGIC}, the session's
 * id and the body, one per line. Passed to the envelope's signer as the
 * body. The magic is no JSON envelope's first byte, so a signed session
 * `POST` is never mistaken for any other signed request, nor the reverse.
 */
export function sessionSignedBase(sid: string, body: Uint8Array): Uint8Array {
  const head = encoder.encode(`${SESSION_MAGIC}\n${sid}\n`);
  const out = new Uint8Array(head.byteLength + body.byteLength);
  out.set(head, 0);
  out.set(body, head.byteLength);
  return out;
}

/** One executor frame as an event of the session's stream. */
export function sessionEvent(seq: number, line: string): string {
  return `id: ${seq}\ndata: ${line}\n\n`;
}

/** What opens a session's stream: a comment, written at once, so the headers go. */
export const SESSION_STREAM_OPENING = ": open\n\n";

/**
 * What a session's routing reads of a text frame's message, unverified:
 * its `op`, its `nonce`, the `sid` of the session a `welcome` resumes and
 * the `received` of the session a `hello` resumes. Each is `undefined` when
 * the message has none of that type.
 */
export interface FrameRoute {
  /** The message's `op`. */
  readonly op: string | undefined;
  /** The message's `nonce`. */
  readonly nonce: string | undefined;
  /** A `welcome`'s `resumed.sid`. */
  readonly resumedSid: string | undefined;
  /** A `hello`'s `resume.received`: the last of the executor's frames the session took in order. */
  readonly resumeReceived: number | undefined;
}

/** The {@link FrameRoute} of a parsed message: an object, not an array. */
function readRoute(value: unknown): FrameRoute | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }
  return {
    op: "op" in value && typeof value.op === "string" ? value.op : undefined,
    nonce:
      "nonce" in value && typeof value.nonce === "string"
        ? value.nonce
        : undefined,
    resumedSid:
      "resumed" in value &&
      typeof value.resumed === "object" &&
      value.resumed !== null &&
      "sid" in value.resumed &&
      typeof value.resumed.sid === "string"
        ? value.resumed.sid
        : undefined,
    resumeReceived:
      "resume" in value &&
      typeof value.resume === "object" &&
      value.resume !== null &&
      "received" in value.resume &&
      typeof value.resume.received === "number" &&
      Number.isSafeInteger(value.resume.received) &&
      value.resume.received >= 0
        ? value.resume.received
        : undefined,
  };
}

/** A text frame's {@link FrameRoute}: read from the JSON after the frame's four spaces. */
export function readFrameRoute(line: string): FrameRoute | undefined {
  let at = -1;
  for (let space = 0; space < 4; space += 1) {
    at = line.indexOf(" ", at + 1);
    if (at < 0) {
      return undefined;
    }
  }
  try {
    return readRoute(JSON.parse(line.slice(at + 1)));
  } catch {
    return undefined;
  }
}

/**
 * The session a `welcome` opens or resumes, from it and the `hello` it
 * answers: the resumed `sid`, else the id made of the two nonces.
 * `undefined` when either is not what it should be. Read without verifying:
 * both sides verify every frame, so this only routes.
 */
export function sessionOfWelcome(
  hello: FrameRoute | undefined,
  welcome: FrameRoute | undefined,
): string | undefined {
  if (welcome?.op !== "welcome") {
    return undefined;
  }
  if (welcome.resumedSid !== undefined) {
    return welcome.resumedSid;
  }
  if (hello?.nonce === undefined || welcome.nonce === undefined) {
    return undefined;
  }
  try {
    return sessionId(hello.nonce, welcome.nonce);
  } catch {
    return undefined;
  }
}
