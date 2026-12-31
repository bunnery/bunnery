/**
 * The WebSocket binding's constants, shared by the worker's facet
 * (`./providers/ws`) and the executor's server (`./remote/serve`), kept
 * with the facet, which may import nothing outside its folder but the
 * public entries: the
 * subprotocol, and the close codes a session's ending maps to.
 *
 * One text message carries one session frame. The upgrade is a signed `GET`:
 * the `bun-jobs-id` and `bun-jobs-signature` headers of a bodiless request,
 * so a replayed or unsigned upgrade is refused with `401` before any socket
 * opens.
 */

/** The subprotocol both sides name in `Sec-WebSocket-Protocol`. */
export const WS_SUBPROTOCOL = "bun-jobs.v1";

/** The close codes of the binding, by what they mean. */
export const WS_CLOSE = {
  /** The session ended as agreed. */
  complete: 1000,
  /** A frame or message the protocol does not allow: a binary message, a bad sequence. */
  protocol: 4400,
  /** A frame or upgrade whose signature failed. */
  signature: 4401,
  /** An executor the listening worker does not accept: its name, or the isolation it declares. */
  unknownExecutor: 4403,
  /** The peer went silent past the liveness timeout. */
  liveness: 4408,
  /** A resume of this session on another socket took it over. */
  superseded: 4409,
  /** A message over the largest the other side takes. */
  tooLarge: 4413,
  /** The executor is at capacity, or could not take the frames as fast as they came. */
  busy: 4429,
  /** The executor is draining: no new work, and the session ends. */
  draining: 4503,
} as const;

/** The close code for a protocol close reason (a problem code, `LIVENESS`, `SUPERSEDED`). */
export function wsCloseCode(reason: string | undefined): number {
  switch (reason) {
    case undefined:
    case "":
    case "COMPLETE":
      return WS_CLOSE.complete;
    case "SIGNATURE_MISSING":
    case "SIGNATURE_INVALID":
    case "SIGNATURE_TIMESTAMP":
    case "REPLAYED":
      return WS_CLOSE.signature;
    case "EXECUTOR_UNKNOWN":
    case "ISOLATION_REQUIRED":
      return WS_CLOSE.unknownExecutor;
    case "LIVENESS":
      return WS_CLOSE.liveness;
    case "SUPERSEDED":
      return WS_CLOSE.superseded;
    case "TOO_LARGE":
    case "FRAME_TOO_LARGE":
      return WS_CLOSE.tooLarge;
    case "BUSY":
      return WS_CLOSE.busy;
    case "DRAINING":
      return WS_CLOSE.draining;
    default:
      return WS_CLOSE.protocol;
  }
}

/**
 * A close reason as Bun sends it: at most 123 bytes of UTF-8, the limit a
 * close frame's reason has. Longer text is cut at a character boundary.
 */
export function wsCloseReason(reason: string | undefined): string {
  if (reason === undefined) {
    return "";
  }
  const bytes = new TextEncoder().encode(reason);
  if (bytes.byteLength <= 123) {
    return reason;
  }
  let end = 123;
  // Back off continuation bytes, so the cut ends on a whole character.
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) {
    end -= 1;
  }
  return new TextDecoder().decode(bytes.subarray(0, end));
}
