/**
 * Client assertions (`private_key_jwt`): a client proves who it is at a token
 * endpoint with its private key, so no secret is shared.
 *
 * ```bash
 * bun 03-tokens/client-assertion.ts
 * ```
 *
 * - `createClientAssertion({ key, clientId, audience, keyId })` makes the
 *   JWT that goes in the form's `client_assertion`; `iss` and `sub` are the
 *   client id, `aud` the token endpoint, with a fresh `jti`, expiring
 *   `lifetime` seconds on (60; at most 300).
 * - `verifyClientAssertion(assertion, { clientId, audience, keys })` checks
 *   it against the client's registered keys. While a client moves to a new
 *   key, both are listed: the one its `kid` names is used.
 * - Its refusals carry a `reason` (no `code`): another audience, another
 *   client, an expired assertion, a key not registered.
 * - A token endpoint claims the `jti` until `exp` plus the skew, so the same
 *   assertion is accepted once.
 */
import { createPublicKey } from "node:crypto";
import type { JsonWebKey, KeyObject } from "node:crypto";
import { createClientAssertion } from "@bunnery/signatures";
import {
  memoryReplayStore,
  verifyClientAssertion,
} from "@bunnery/signatures/server";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("client assertions at a token endpoint");

const TOKEN_URL = "https://auth.example.com/oauth/token";

/** A fresh Ed25519 key pair and its public half as a `KeyObject`. */
async function keyPair() {
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, false, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const key = createPublicKey({
    key: (await crypto.subtle.exportKey("jwk", pair.publicKey)) as JsonWebKey,
    format: "jwk",
  });
  return { pair, key };
}

const old = await keyPair();
const current = await keyPair();
/** The client's registered keys, both while it moves to the new one. */
const registered: { keyId: string; key: KeyObject }[] = [
  { keyId: "orders-2025", key: old.key },
  { keyId: "orders-2026", key: current.key },
];
const replay = memoryReplayStore();

/** The token endpoint's check, then the jti claimed. */
async function tokenEndpoint(assertion: string, audience = TOKEN_URL) {
  const result = verifyClientAssertion(assertion, {
    clientId: "orders-app",
    audience,
    keys: registered,
  });
  if (!result.ok) return { ok: false, reason: result.reason };
  const ttl = (result.exp + 30) * 1000 - Date.now();
  if (!(await replay.claim(`assertion:orders-app:${result.jti}`, ttl)))
    return { ok: false, reason: "replayed" };
  return { ok: true, keyId: result.keyId };
}

/* ------------------------------------------------------------------ */
step("the client's assertion, with the new key");
const assertion = await createClientAssertion({
  key: current.pair.privateKey,
  clientId: "orders-app",
  audience: TOKEN_URL,
  keyId: "orders-2026",
});
const form = new URLSearchParams({
  grant_type: "client_credentials",
  client_assertion_type:
    "urn:ietf:params:oauth:client-assertion-type:jwt-bearer",
  client_assertion: assertion,
});
show("the form", `${form.toString().slice(0, 120)}…`);
const claims = JSON.parse(
  new TextDecoder().decode(
    Uint8Array.fromBase64(assertion.split(".")[1] ?? "", {
      alphabet: "base64url",
    }),
  ),
) as { iss: string; sub: string; aud: string; exp: number; iat: number };
checkEqual(
  "iss and sub are the client id",
  [claims.iss, claims.sub],
  ["orders-app", "orders-app"],
);
checkEqual("aud is the token endpoint", claims.aud, TOKEN_URL);
checkEqual("it expires 60 seconds on", claims.exp - claims.iat, 60);
checkEqual(
  "accepted, by the key its kid names",
  await tokenEndpoint(assertion),
  {
    ok: true,
    keyId: "orders-2026",
  },
);
checkEqual(
  "the same assertion again",
  (await tokenEndpoint(assertion)).reason,
  "replayed",
);

/* ------------------------------------------------------------------ */
step("the old key still works while both are registered");
const withOld = await createClientAssertion({
  key: old.pair.privateKey,
  clientId: "orders-app",
  audience: TOKEN_URL,
  keyId: "orders-2025",
});
checkEqual(
  "accepted, by the old key",
  (await tokenEndpoint(withOld)).keyId,
  "orders-2025",
);

/* ------------------------------------------------------------------ */
step("what is refused");
const elsewhere = await createClientAssertion({
  key: current.pair.privateKey,
  clientId: "orders-app",
  audience: "https://auth.other.example/oauth/token",
  keyId: "orders-2026",
});
const audience = await tokenEndpoint(elsewhere);
show("made for another token endpoint", audience);
checkEqual("made for another token endpoint", audience.ok, false);
const otherClient = await createClientAssertion({
  key: current.pair.privateKey,
  clientId: "billing-app",
  audience: TOKEN_URL,
  keyId: "orders-2026",
});
checkEqual(
  "made for another client",
  (await tokenEndpoint(otherClient)).ok,
  false,
);
const expired = await createClientAssertion({
  key: current.pair.privateKey,
  clientId: "orders-app",
  audience: TOKEN_URL,
  keyId: "orders-2026",
  now: Date.now() - 5 * 60_000,
});
checkEqual("made five minutes ago", (await tokenEndpoint(expired)).ok, false);
const stranger = await keyPair();
const unregistered = await createClientAssertion({
  key: stranger.pair.privateKey,
  clientId: "orders-app",
  audience: TOKEN_URL,
  keyId: "orders-2026",
});
const forged = await tokenEndpoint(unregistered);
check(
  "signed with a key that is not registered",
  !forged.ok && typeof forged.reason === "string",
  forged,
);
await checkRejects(
  "a lifetime past 300 seconds",
  () =>
    createClientAssertion({
      key: current.pair.privateKey,
      clientId: "orders-app",
      audience: TOKEN_URL,
      lifetime: 600,
    }),
  { name: "RangeError" },
);

summary();
