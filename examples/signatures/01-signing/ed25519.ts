/**
 * Signing a request with Ed25519, and every option `signRequest()` takes.
 *
 * ```bash
 * bun 01-signing/ed25519.ts
 * ```
 *
 * - `signRequest(request, { alg, key, keyId })` answers a copy of the
 *   request with `Signature-Input` and `Signature`, and a `Content-Digest`
 *   when it has a body and none yet. It covers `@method` and `@target-uri`,
 *   and with a body `content-digest` and `content-type` too.
 * - The server holds only the public key: `verifyRequestSignature()` takes a
 *   `KeyObject` from `node:crypto`, here made from the public key's JWK.
 * - `tag`, `components`, `label`, `lifetime`, `nonce` and `now` change what is
 *   signed; each shows up in `Signature-Input`, which the example reads back
 *   with `parseSignatureInput()`.
 * - It throws a `TypeError` for a body without a `Content-Type`, a label the
 *   request already has, a covered field the request lacks, or a key that does
 *   not suit `alg`; a `RangeError` for a `lifetime` past 300 seconds.
 */
import { createPublicKey } from "node:crypto";
import type { JsonWebKey } from "node:crypto";
import { parseSignatureInput, signRequest } from "@bunnery/signatures";
import { verifyRequestSignature } from "@bunnery/signatures/server";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("signing a request with Ed25519");

// The partner's key pair. The private half can stay non-extractable: only
// the public half is exported, for the server.
const keys = (await crypto.subtle.generateKey({ name: "Ed25519" }, false, [
  "sign",
  "verify",
])) as CryptoKeyPair;
const publicKey = createPublicKey({
  key: (await crypto.subtle.exportKey("jwk", keys.publicKey)) as JsonWebKey,
  format: "jwk",
});

/** The order a partner sends. */
const order = () =>
  new Request("https://api.example.com/orders?source=partner", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ item: "bread", quantity: 2 }),
  });

/** Checks `signed` as the server would, with the partner's public key. */
async function verify(signed: Request, options: { tag?: string } = {}) {
  return verifyRequestSignature(
    {
      method: signed.method,
      url: signed.url,
      headers: signed.headers,
      body: new Uint8Array(await signed.clone().arrayBuffer()),
    },
    {
      alg: "ed25519",
      keys: (keyId) => (keyId === "partner-1" ? publicKey : undefined),
      ...options,
    },
  );
}

/* ------------------------------------------------------------------ */
step("the defaults");
const signed = await signRequest(order(), {
  alg: "ed25519",
  key: keys.privateKey,
  keyId: "partner-1",
});
show("Signature-Input", signed.headers.get("signature-input"));
show("Content-Digest", signed.headers.get("content-digest"));
const input = parseSignatureInput(signed.headers.get("signature-input") ?? "");
const sig1 = input?.get("sig1");
checkEqual(
  "it covers the method, the URL, the digest and the type",
  sig1?.components,
  ["@method", "@target-uri", "content-digest", "content-type"],
);
checkEqual("keyid names the key", sig1?.params.keyid, "partner-1");
checkEqual(
  "it expires 60 seconds after it was made",
  (sig1?.params.expires ?? 0) - (sig1?.params.created ?? 0),
  60,
);
check(
  "a 128-bit nonce, which the server accepts once",
  (sig1?.params.nonce ?? "").length >= 22,
  sig1?.params.nonce,
);
check(
  "a Content-Digest was added for the body",
  signed.headers.get("content-digest")?.startsWith("sha-256=:") === true,
);
const accepted = await verify(signed);
show("the server's answer", accepted);
checkEqual("the server accepts it", accepted.ok, true);

/* ------------------------------------------------------------------ */
step("the options: tag, components, label, lifetime, nonce and now");
const now = Date.parse("2026-12-25T09:00:00Z");
const tuned = await signRequest(
  new Request(order(), {
    headers: {
      "content-type": "application/json",
      authorization: "Bearer demo-token-not-a-real-secret",
    },
  }),
  {
    alg: "ed25519",
    key: keys.privateKey,
    keyId: "partner-1",
    tag: "partner-orders",
    components: ["authorization"],
    label: "orders",
    lifetime: 300,
    nonce: "order-2026-12-25-0001",
    now,
  },
);
const orders = parseSignatureInput(
  tuned.headers.get("signature-input") ?? "",
)?.get("orders");
show("Signature-Input", tuned.headers.get("signature-input"));
check(
  "the authorization header is covered as well",
  orders?.components.includes("authorization") === true,
  orders?.components,
);
checkEqual(
  "the label names the member",
  tuned.headers.get("signature")?.startsWith("orders=:"),
  true,
);
checkEqual("created is now, in seconds", orders?.params.created, now / 1000);
checkEqual("it lasts 300 seconds", orders?.params.expires, now / 1000 + 300);
checkEqual("the nonce is ours", orders?.params.nonce, "order-2026-12-25-0001");
checkEqual("the tag says what it is for", orders?.params.tag, "partner-orders");
const atTheTime = verifyRequestSignature(
  {
    method: tuned.method,
    url: tuned.url,
    headers: tuned.headers,
    body: new Uint8Array(await tuned.clone().arrayBuffer()),
  },
  {
    alg: "ed25519",
    keys: () => publicKey,
    tag: "partner-orders",
    components: ["authorization"],
    now: now + 1_000,
  },
);
checkEqual(
  "checked at the time, by its tag and asking for authorization: accepted",
  atTheTime.ok,
  true,
);

/* ------------------------------------------------------------------ */
step("what signRequest() refuses");
await checkRejects(
  "a body without a Content-Type",
  () =>
    signRequest(
      new Request("https://api.example.com/orders", {
        method: "POST",
        body: new Uint8Array([1, 2, 3]),
      }),
      { alg: "ed25519", key: keys.privateKey, keyId: "partner-1" },
    ),
  { name: "TypeError" },
);
await checkRejects(
  "a label the request already carries",
  () =>
    signRequest(signed, {
      alg: "ed25519",
      key: keys.privateKey,
      keyId: "partner-1",
    }),
  { name: "TypeError" },
);
await checkRejects(
  "a covered field the request lacks",
  () =>
    signRequest(order(), {
      alg: "ed25519",
      key: keys.privateKey,
      keyId: "partner-1",
      components: ["authorization"],
    }),
  { name: "TypeError" },
);
await checkRejects(
  "an Ed25519 key for hmac-sha256",
  () =>
    signRequest(order(), {
      alg: "hmac-sha256",
      key: keys.privateKey,
      keyId: "partner-1",
    }),
  { name: "TypeError" },
);
await checkRejects(
  "a lifetime past 300 seconds",
  () =>
    signRequest(order(), {
      alg: "ed25519",
      key: keys.privateKey,
      keyId: "partner-1",
      lifetime: 301,
    }),
  { name: "RangeError" },
);

summary();
