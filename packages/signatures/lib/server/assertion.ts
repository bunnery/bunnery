/** Checking a `private_key_jwt` client assertion (RFC 7523 §3) on `node:crypto`, synchronously. */
import type {
  AssertionVerification,
  VerifyClientAssertionOptions,
} from "./types";
import {
  MAX_ID_LENGTH,
  readNow,
  readSeconds,
  splitJws,
  verifyJose,
} from "./jose";

/** An answer that refuses. */
function refuse(reason: string): AssertionVerification {
  return {
    ok: false,
    reason: `the client assertion is refused: ${reason}`,
    keyId: undefined,
    jti: undefined,
    exp: undefined,
  };
}

/** Whether `value` is a finite number. */
function isTime(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/**
 * Checks a client assertion (RFC 7523 §3), synchronously: one compact JWS
 * of at most 8 KiB, `alg` `EdDSA` or `ES256`, signed by one of the client's
 * `keys` (the one its `kid` names, or any without a `kid`); `iss` and `sub`
 * the client id; `aud` one of `audience` (a string, or a list of which one
 * must match); `exp` not past (with `skew`) and at most `maxLifetime`
 * seconds after `iat` (or now); `iat` and `nbf`, when there, not ahead; and
 * a `jti` of 1 to 128 characters.
 *
 * It never throws for anything the client sent; on success, claim the
 * `jti` in a replay store until `exp` plus `skew`.
 *
 * ```ts
 * const result = verifyClientAssertion(body.client_assertion, {
 *   clientId: body.client_id,
 *   audience: "https://api.example.com/oauth/token",
 *   keys: client.keys,
 * });
 * ```
 *
 * @param assertion The `client_assertion` parameter.
 */
export function verifyClientAssertion(
  assertion: string | null | undefined,
  options: VerifyClientAssertionOptions,
): AssertionVerification {
  const now = readNow(options.now) / 1000;
  const maxLifetime = readSeconds(options.maxLifetime, "maxLifetime", 300);
  const skew = readSeconds(options.skew, "skew", 30);
  const audiences =
    typeof options.audience === "string"
      ? [options.audience]
      : options.audience;
  if (typeof assertion !== "string" || assertion === "")
    return refuse("there is none");
  const jws = splitJws(assertion);
  if (typeof jws === "string") return refuse(jws);
  const { header, payload } = jws;
  if (header.alg !== "EdDSA" && header.alg !== "ES256")
    return refuse('its alg is not "EdDSA" or "ES256"');

  let keyId: string | undefined;
  if (header.kid !== undefined) {
    const named = options.keys.find((entry) => entry.keyId === header.kid);
    if (named === undefined)
      return refuse("its kid names no key of the client");
    if (verifyJose(header.alg, named.key, jws.signingInput, jws.signature))
      keyId = named.keyId;
  } else {
    for (const entry of options.keys)
      if (verifyJose(header.alg, entry.key, jws.signingInput, jws.signature)) {
        keyId = entry.keyId;
        break;
      }
  }
  if (keyId === undefined)
    return refuse("its signature does not verify with the client's keys");

  const { iss, sub, aud, exp, iat, nbf, jti } = payload;
  if (iss !== options.clientId || sub !== options.clientId)
    return refuse("its iss and sub must be the client id");
  const audList = Array.isArray(aud) ? aud : [aud];
  if (
    !audList.some(
      (entry) => typeof entry === "string" && audiences.includes(entry),
    )
  )
    return refuse("its aud is not this server");
  if (!isTime(exp)) return refuse("its exp is not a number");
  if (exp < now - skew) return refuse("it has expired");
  if (iat !== undefined && (!isTime(iat) || iat > now + skew))
    return refuse("its iat is not a time in the past");
  if (nbf !== undefined && (!isTime(nbf) || nbf > now + skew))
    return refuse("it is not valid yet");
  if (exp - (isTime(iat) ? iat : now) > maxLifetime)
    return refuse(`it may live at most ${maxLifetime} seconds`);
  if (typeof jti !== "string" || jti === "" || jti.length > MAX_ID_LENGTH)
    return refuse(`its jti must have 1 to ${MAX_ID_LENGTH} characters`);
  return { ok: true, keyId, jti, exp, reason: undefined };
}
