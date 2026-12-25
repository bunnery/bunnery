/**
 * Signing with a secret both sides hold: `alg: "hmac-sha256"`.
 *
 * ```bash
 * bun 01-signing/hmac.ts
 * ```
 *
 * - The client's key is the secret's bytes (32 or more) or an HMAC SHA-256
 *   `CryptoKey`, which can be non-extractable. Both sign the same way, so a
 *   server cannot tell which one the client used.
 * - The server's key is the secret's bytes, or a secret `KeyObject` from
 *   `createSecretKey()`.
 * - A secret shorter than 32 bytes is refused with a `RangeError`, and a
 *   server whose `keys()` answers an Ed25519 public key for an HMAC signature
 *   refuses with `signature-unknown-key`: the key is not of `alg`'s kind.
 * - The secret here is generated for the run. A real one is made once
 *   (`openssl rand -base64 32`) and kept in your secret store.
 */
import { createPublicKey, createSecretKey } from "node:crypto";
import type { JsonWebKey } from "node:crypto";
import { signRequest } from "@bunnery/signatures";
import { verifyRequestSignature } from "@bunnery/signatures/server";
import type { VerifyRequestSignatureOptions } from "@bunnery/signatures/server";
import { checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("signing with a shared secret");

const secret = crypto.getRandomValues(new Uint8Array(32));

/** A webhook the partner sends. */
const webhook = () =>
  new Request("https://hooks.example.com/payments", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ event: "payment.settled", amount: 1250 }),
  });

/** The server's check of `request`, with the key `keys()` answers. */
async function verify(
  request: Request,
  keys: VerifyRequestSignatureOptions["keys"],
) {
  return verifyRequestSignature(
    {
      method: request.method,
      url: request.url,
      headers: request.headers,
      body: new Uint8Array(await request.clone().arrayBuffer()),
    },
    { alg: "hmac-sha256", keys },
  );
}

/* ------------------------------------------------------------------ */
step("the secret's bytes, on both sides");
const withBytes = await signRequest(webhook(), {
  alg: "hmac-sha256",
  key: secret,
  keyId: "hooks-2026",
});
show("Signature", withBytes.headers.get("signature"));
const byBytes = await verify(withBytes, (keyId) =>
  keyId === "hooks-2026" ? secret : undefined,
);
checkEqual("accepted, with the secret's bytes", byBytes.ok, true);

/* ------------------------------------------------------------------ */
step("a non-extractable CryptoKey on the client, a KeyObject on the server");
const cryptoKey = await crypto.subtle.importKey(
  "raw",
  secret,
  { name: "HMAC", hash: "SHA-256" },
  false,
  ["sign"],
);
const withKey = await signRequest(webhook(), {
  alg: "hmac-sha256",
  key: cryptoKey,
  keyId: "hooks-2026",
});
const secretKey = createSecretKey(secret);
const byKeyObject = await verify(withKey, () => secretKey);
checkEqual("accepted, with a secret KeyObject", byKeyObject.ok, true);

const wrongSecret = crypto.getRandomValues(new Uint8Array(32));
const forged = await signRequest(webhook(), {
  alg: "hmac-sha256",
  key: wrongSecret,
  keyId: "hooks-2026",
});
const refused = await verify(forged, () => secret);
checkEqual(
  "signed with another secret: invalid",
  refused.code,
  "signature-invalid",
);

/* ------------------------------------------------------------------ */
step("keys that do not fit");
await checkRejects(
  "a secret of 16 bytes",
  () =>
    signRequest(webhook(), {
      alg: "hmac-sha256",
      key: new Uint8Array(16),
      keyId: "hooks-2026",
    }),
  { name: "RangeError" },
);
const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
  "sign",
  "verify",
])) as CryptoKeyPair;
const edPublic = createPublicKey({
  key: (await crypto.subtle.exportKey("jwk", pair.publicKey)) as JsonWebKey,
  format: "jwk",
});
const notHmac = await verify(withBytes, () => edPublic);
checkEqual(
  "an Ed25519 public key for an HMAC signature",
  notHmac.code,
  "signature-unknown-key",
);

summary();
