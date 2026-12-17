/** The errors both halves throw. No message holds a key or a decrypted value. */

/** Why a message could not be decrypted; see {@link DecryptionError.code}. */
export type DecryptionErrorCode =
  | "MALFORMED"
  | "UNKNOWN_KEY"
  | "DECRYPTION_FAILED"
  | "WRONG_PURPOSE"
  | "POST_QUANTUM_REQUIRED";

/** Each code's message. Deliberately short: it may reach whoever sent the message. */
const MESSAGES: Readonly<Record<DecryptionErrorCode, string>> = {
  MALFORMED: "The value is not an encrypted message",
  UNKNOWN_KEY: "The message was encrypted with a key this server does not have",
  DECRYPTION_FAILED: "The message could not be decrypted",
  WRONG_PURPOSE: "The message was encrypted for another purpose",
  POST_QUANTUM_REQUIRED:
    "The message was encrypted without the post-quantum protection this server requires",
};

/**
 * A message that could not be decrypted. The sender controls the message, so
 * this is the sender's error (an HTTP `400`), not the server's.
 */
export class DecryptionError extends Error {
  /** The error's name, for a check that does not depend on the class. */
  override readonly name = "DecryptionError";
  /**
   * - `MALFORMED`: not a message of this format or version;
   * - `UNKNOWN_KEY`: its key id is not in the ring (a retired key, or
   *   another environment's);
   * - `DECRYPTION_FAILED`: it was changed, cut short, encrypted for another
   *   `audience`, or with another key under the same id;
   * - `WRONG_PURPOSE`: it opened, and was encrypted for another purpose;
   * - `POST_QUANTUM_REQUIRED`: it was encrypted with X25519 alone, and the
   *   decryptor has `requirePostQuantum`.
   */
  readonly code: DecryptionErrorCode;

  /**
   * @param code    What went wrong.
   * @param options The cause, when a key source failed.
   */
  constructor(code: DecryptionErrorCode, options?: ErrorOptions) {
    super(MESSAGES[code], options);
    this.code = code;
  }
}

/**
 * The browser cannot encrypt: the page is not served over HTTPS (or from
 * localhost), or the browser is older than the algorithm. Nothing was sent,
 * and nothing falls back to plain text.
 */
export class EncryptionUnsupportedError extends Error {
  /** The error's name, for a check that does not depend on the class. */
  override readonly name = "EncryptionUnsupportedError";
  /** `"insecure-context"`: serve the page over HTTPS. `"algorithm"`: the browser has no X25519. */
  readonly reason: "insecure-context" | "algorithm";

  /**
   * @param reason  What is missing.
   * @param options The cause, when the platform gave one.
   */
  constructor(
    reason: "insecure-context" | "algorithm",
    options?: ErrorOptions,
  ) {
    super(
      reason === "insecure-context"
        ? "Encryption needs a secure page: serve it over HTTPS, or from localhost"
        : "This browser cannot encrypt with X25519: Chrome 133, Firefox 130 or Safari 17 is needed",
      options,
    );
    this.reason = reason;
  }
}
