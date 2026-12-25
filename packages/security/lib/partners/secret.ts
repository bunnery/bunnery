/** Client secrets the server makes: shown once, stored as a hash. */
import type { IssuedClientSecret } from "./types";
import { createHash } from "node:crypto";
import { ConfigError } from "@bunnery/common";

/** A key id: what a credential's id may be. */
const KEY_ID = /^[\w.-]{1,64}$/;

/**
 * Makes a client secret for a partner's `client_secret` client: 32 random
 * bytes, answered once as base64url, and the credential to store, which
 * keeps only the secret's SHA-256. To rotate, add the new credential beside
 * the old one and set the old one's `notAfter`.
 *
 * ```ts
 * const { secret, credential } = issueClientSecret({ notBefore: Date.now() });
 * await save({ ...client, clientAuth: { method: "client_secret", secrets: [old, credential] } });
 * showOnce(secret);
 * ```
 */
export function issueClientSecret(
  options: {
    /** The key id. Default: a new random one. */
    readonly keyId?: string;
    /** Accepted from (ms since the epoch). Default: at once. */
    readonly notBefore?: number;
    /** Accepted until (ms since the epoch). Default: until removed. */
    readonly notAfter?: number;
  } = {},
): IssuedClientSecret {
  const keyId =
    options.keyId ??
    `cs_${crypto.getRandomValues(new Uint8Array(9)).toBase64({ alphabet: "base64url" })}`;
  if (typeof keyId !== "string" || !KEY_ID.test(keyId))
    throw new ConfigError(
      "issueClientSecret(): keyId must be 1 to 64 letters, digits, `_`, `.` or `-`",
    );
  for (const name of ["notBefore", "notAfter"] as const) {
    const value = options[name];
    if (value !== undefined && !Number.isFinite(value))
      throw new ConfigError(
        `issueClientSecret(): ${name} must be a time in milliseconds since the epoch`,
      );
  }
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const secret = bytes.toBase64({ alphabet: "base64url", omitPadding: true });
  bytes.fill(0);
  return {
    secret,
    credential: {
      keyId,
      sha256: createHash("sha256").update(secret).digest("hex"),
      ...(options.notBefore === undefined
        ? {}
        : { notBefore: options.notBefore }),
      ...(options.notAfter === undefined ? {} : { notAfter: options.notAfter }),
    },
  };
}
