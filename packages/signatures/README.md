# @bunnery/signatures

> **Being built.** This package is new in 4.4.0, and its parts land one by
> one. This README describes what has landed.

Signed HTTP requests and proof of possession, for a Bun server and a
browser alike. A client signs a request (RFC 9421, HTTP Message
Signatures), proves it holds the key a token is bound to (DPoP, RFC 9449),
or authenticates to a token endpoint with a key instead of a secret
(`private_key_jwt`, RFC 7523); a server checks each, synchronously. With
them: `Content-Digest` (RFC 9530), JWK thumbprints (RFC 7638) and the
stores that make each nonce count once. No dependency, and nothing runs
when it is imported.

## Contents

- [Requirements](#requirements)
- [Installation](#installation)
- [Signing a request](#signing-a-request)
- [Verifying a request](#verifying-a-request)
- [Replay stores](#replay-stores)
- [DPoP proofs](#dpop-proofs)
- [Client assertions](#client-assertions)
- [With @bunnery/client](#with-bunneryclient)
- [The signature base](#the-signature-base)
- [Reading and writing Signature-Input](#reading-and-writing-signature-input)
- [Content-Digest](#content-digest)
- [JWK thumbprints](#jwk-thumbprints)
- [Limits](#limits)
- [What it exports](#what-it-exports)
- [Browser safety and tree-shaking](#browser-safety-and-tree-shaking)

## Requirements

- **Bun 1.4.2 or later** on the server. The root entry runs in any browser
  with WebCrypto, which browsers offer on HTTPS pages only, and with
  Ed25519 for `"ed25519"` and `EdDSA` (every current browser; use ECDSA
  P-256 for DPoP where it is missing).
- **TypeScript 5.9, 6.0 or 7.0**, if you type-check.
- **`@bunnery/client`**, only for `@bunnery/signatures/client`: an optional
  peer, which nothing else needs.

## Installation

```sh
bun add @bunnery/signatures
```

## Signing a request

```ts
import { signRequest } from "@bunnery/signatures";

const key = await crypto.subtle.importKey("jwk", privateJwk, { name: "Ed25519" }, false, ["sign"]);
const signed = await signRequest(
  new Request("https://api.example.com/orders", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(order),
  }),
  { alg: "ed25519", key, keyId: "k1" },
);
await fetch(signed);
```

**`signRequest(request, options)`** answers a copy of the request with a
`Signature-Input` and a `Signature`, and a `Content-Digest` when it has a
body and none yet. It covers `@method`, `@target-uri` and, with a body,
`content-digest` and `content-type`; its parameters are `created`,
`expires`, `nonce`, `keyid` and `tag`.

| Option | Default | What |
|---|---|---|
| `alg` | (required) | `"ed25519"`, where the server holds only the public key, or `"hmac-sha256"`, a secret both sides hold |
| `key` | (required) | A private Ed25519 `CryptoKey`; for HMAC, the secret's bytes (32 or more) or an HMAC SHA-256 `CryptoKey`. Non-extractable keys work |
| `keyId` | (required) | The key's id, as the server registered it |
| `tag` | none | What the signature is for; a server that names one picks this signature by it |
| `components` | none | More to cover, such as `"authorization"` |
| `label` | `"sig1"` | The member's name in both fields; it carries no meaning |
| `lifetime` | `60` | Seconds until it expires, 1 to 300 |
| `nonce` | 128 random bits | Accepted once by the server |
| `now` | `Date.now()` | The time to sign at, in milliseconds |

It throws a `TypeError` for a key that does not suit `alg`, a body without
a `Content-Type`, a label already on the request, or a covered field the
request lacks; a `RangeError` for a short secret or a `lifetime` past 300.

**Sign last, and send what you signed.** The URL is covered as it is: a
query re-ordered, or a header the signature covers changed after signing,
fails verification. The `Request` returned carries the body, so send it
with `fetch(signed)`.

## Verifying a request

```ts
import { verifyRequestSignature } from "@bunnery/signatures/server";

const result = verifyRequestSignature(
  { method: req.method, url: `https://api.example.com${req.originalUrl}`, headers: req.headersObj, body: req.buffer },
  { alg: "ed25519", keys: (keyId) => publicKeys.get(keyId) },
);
if (!result.ok) return res.status(401).json({ code: result.code, detail: result.detail });
if (!(await replay.claim(`sig:${result.keyId}:${result.nonce}`, result.nonceTtlMs)))
  return res.status(401).json({ code: "signature-replay" });
```

On @bunnery/common, pass `req.headersObj`, the request's `Headers`, not
`req.headers`, which is a plain object without `get()`.

**`verifyRequestSignature(message, options)`** checks a request,
synchronously, on `node:crypto`, and answers `{ ok: true, keyId, nonce,
nonceTtlMs }` or `{ ok: false, code, detail }`. It never throws for what a
client sent, only for options that are wrong.

- **`message`** is the method, **the URL the client addressed**, the fields
  and the body's bytes as received. Behind a proxy that ends TLS,
  `req.url` is `http:` and the internal host: build the URL from your
  configured public origin and the path and query as received, never from
  `Host` or `X-Forwarded-*`.
- **`keys(keyId)`** answers the key, or `undefined` for one that is unknown
  or revoked: a public Ed25519 `KeyObject`, or for HMAC the secret's bytes
  or a secret `KeyObject`.
- **The other options:** `tag` (pick the signature with this tag; without
  it, the request must carry exactly one), `components` (more that must be
  covered), `now`, `maxLifetime` (300 seconds), `skew` (30 seconds).

The checks run in this order, each with its `code`:

| Code | When |
|---|---|
| `signature-missing` | No `Signature-Input` or `Signature`, or no signature with the `tag` |
| `signature-malformed` | A field that does not parse, over 8 KiB or 4 signatures; several signatures and no `tag`; `created`, `expires`, `nonce` or `keyid` missing; a nonce over 128 characters |
| `signature-components` | `@method`, `@target-uri`, with a body `content-digest` and `content-type`, or one of `components`, not covered |
| `signature-algorithm` | An `alg` parameter other than `alg` |
| `signature-window` | Longer than `maxLifetime`, created in the future or expired, past the skew |
| `signature-unknown-key` | `keys()` knows no such key, or it is not of `alg`'s kind |
| `signature-invalid` | The signature does not verify |
| `signature-digest` | The body does not match its `Content-Digest` |

The signature is checked before the body is hashed, so a forgery costs no
hash. On `signature-invalid`, `result.base` is the signature base the server
built: show it to a client **in development** and the line that differs
says what it signed differently (usually `@target-uri`).

The last check is the caller's: **claim the nonce** in a replay store for
`nonceTtlMs` (until `expires` plus the skew, at least 10 minutes), and
answer `signature-replay` when it was claimed before.

**`verifyContentDigest(field, body)`** is the digest check alone: `true`
when `sha-256` or `sha-512` is there and each one there matches the bytes.

## Replay stores

```ts
import { memoryReplayStore, replayStore } from "@bunnery/signatures/server";

const replay = replayStore(cache);   // shared by every instance, on @bunnery/cache
const local = memoryReplayStore();   // one process
```

A `ReplayStore` has one method, `claim(id, ttlMs)`: `true` the first time,
`false` while the id is kept, in one atomic step.

- **`memoryReplayStore({ max })`** keeps the ids in the process, at most
  `max` (100,000 by default). When it is full of ids still live, `claim`
  throws rather than forget one: answer 503, never let the request through.
- **`replayStore(cache)`** counts each id with a `@bunnery/cache` cache's
  atomic `increment`, so every instance shares it. A cache that is down
  rejects the claim. Use a backend that does not evict keys (a Redis with
  `maxmemory-policy noeviction`): an evicted id lets its copy through.
- **Key the ids** by kind and client (`sig:<client>:<nonce>`), so two
  clients' nonces never collide.

## DPoP proofs

A DPoP proof (RFC 9449) shows that a request comes from the holder of the
key an access token is bound to, so a stolen token is useless alone.

```ts
import { createDpopProof } from "@bunnery/signatures";

const key = await crypto.subtle.generateKey({ name: "Ed25519" }, false, ["sign", "verify"]);
const proof = await createDpopProof({ key, method: "GET", url: "https://api.example.com/orders", accessToken });
await fetch("https://api.example.com/orders", { headers: { authorization: `DPoP ${accessToken}`, dpop: proof } });
```

- **`createDpopProof({ key, method, url, accessToken?, now? })`** makes one
  proof for one request: an Ed25519 (`EdDSA`) or ECDSA P-256 (`ES256`) key
  pair, whose private half may be non-extractable. Leave out `accessToken`
  at the token endpoint; the token that comes back is bound to the key.
- **`verifyDpopProof(proof, { method, url, accessToken?, jkt?, now?, maxAge?, skew? })`**
  checks the `DPoP` header: one JWS of at most 8 KiB, `typ` `dpop+jwt`,
  `EdDSA` or `ES256`, a public key with no private member, the signature,
  a `jti` of 1 to 128 characters, `htm` and `htu` (query and fragment
  aside), `iat` within `maxAge` (300 s) and `skew` (30 s), `ath` for the
  token and, with `jkt` (the token's `cnf.jkt`), the key's thumbprint. It
  answers `{ ok: true, jkt, jti, iat }` or `{ ok: false, code, reason }`,
  `code` being `dpop-key-mismatch` for another key and `dpop-proof-invalid`
  otherwise. Claim the `jti` in a replay store.

## Client assertions

A client assertion (`private_key_jwt`, RFC 7523) authenticates a client at
a token endpoint with its private key, so no secret is shared.

```ts
import { createClientAssertion } from "@bunnery/signatures";

const assertion = await createClientAssertion({
  key: privateKey,
  clientId: "orders-app",
  audience: "https://api.example.com/oauth/token",
  keyId: "k1",
});
// client_assertion_type=urn:ietf:params:oauth:client-assertion-type:jwt-bearer&client_assertion=…
```

- **`createClientAssertion({ key, clientId, audience, keyId?, lifetime?, now? })`**:
  `iss` and `sub` the client id, `aud` the token endpoint, a fresh `jti`,
  and `exp` `lifetime` seconds on (60; at most 300). Ed25519 or P-256.
- **`verifyClientAssertion(assertion, { clientId, audience, keys, now?, maxLifetime?, skew? })`**
  checks it against the client's keys (`[{ keyId, key }]`, `KeyObject`s;
  the one its `kid` names, or each in turn), and `iss`, `sub`, `aud` (one of
  `audience`), `exp`, `iat`, `nbf` and `jti`. It answers
  `{ ok: true, keyId, jti, exp }` or `{ ok: false, reason }`. Claim the
  `jti` until `exp` plus the skew.

## With @bunnery/client

`@bunnery/signatures/client` holds three middleware for a
`@bunnery/client` client. Each runs on every
attempt, so a retry is signed and proved afresh.

```ts
import { createClient } from "@bunnery/client";
import { dpop, signRequests } from "@bunnery/signatures/client";

const api = createClient<Routes>({
  baseUrl: "https://api.example.com",
  auth: { token: () => accessToken },
  middleware: [
    dpop({ key: dpopKeys }),
    signRequests({ alg: "ed25519", key: signingKey, keyId: "k1", tag: "partner" }),
  ],
});
```

- **`signRequests(options)`** signs each request with `signRequest()`;
  its options, less `nonce` and `now`, which every attempt makes anew.
  **Put it last**: a middleware after it that changes a covered header or
  the URL breaks the signature.
- **`dpop({ key })`** sends a DPoP proof made with the key pair. A request
  with `Authorization: Bearer <token>` goes out as `Authorization: DPoP
  <token>`, its proof bound to the token; one without a token carries the
  proof alone, as a token request does. `@bunnery/client`'s `auth` sets the
  token before any middleware runs. Keep the key pair as long as the tokens
  bound to it live.
- **`withContentDigest({ algorithm? })`** adds a `Content-Digest`
  (`"sha-256"` by default) to each request with a body and none yet, for a
  client that does not sign; `signRequests()` adds one itself.

## The signature base

A signature covers a list of a request's **components**: derived ones such as
its method (`@method`) and the URL it is sent to (`@target-uri`), and fields
by their lower-case name (`content-type`). The **signature base** is the text
that is signed: one line per component, then the signature's parameters.
Signer and verifier each build it, and the signature only verifies when the
two texts are the same byte for byte.

```ts
import { signatureBase } from "@bunnery/signatures";

const request = new Request("https://api.example.com/orders?page=2", {
  method: "POST",
  headers: { "content-type": "application/json" },
});
console.log(
  signatureBase(request, {
    components: ["@method", "@target-uri", "content-type"],
    params: { created: 1700000000, keyid: "k1" },
  }),
);
// "@method": POST
// "@target-uri": https://api.example.com/orders?page=2
// "content-type": application/json
// "@signature-params": ("@method" "@target-uri" "content-type");created=1700000000;keyid="k1"
```

- **`signatureBase(message, input)`** takes a `Request`, or any object with
  its `method`, absolute `url` and `headers`. On a server, pass the URL the
  client addressed, not the one a proxy forwarded to: behind a proxy that
  ends TLS, `request.url` starts with `http:` and names the internal host.
- **When a signature does not verify, print the base on both sides** and
  compare them line by line. The usual cause is `@target-uri`: sign the
  public URL you send to, with its query in the order you send it. A query
  re-ordered after signing, or a trailing slash added, breaks the signature.
- **It throws an `Error`** when the base cannot be built: a covered field the
  request does not have, a component listed twice, `@signature-params`
  listed as a component, a component that is not supported, or a value with
  a character that is not printable ASCII (so a value cannot forge a line).

The derived components are `@method`, `@target-uri`, `@authority` (the host
in lower case, without the default port), `@scheme`, `@request-target`,
`@path` (before percent-decoding) and `@query` (`?` alone when there is no
query). A field sent several times is joined with `, `, as `Headers` joins
it.

## Reading and writing Signature-Input

```ts
import { parseSignatureInput, serializeSignatureInput } from "@bunnery/signatures";

const inputs = parseSignatureInput(
  'sig1=("@method" "@target-uri");created=1700000000;keyid="k1";tag="partner"',
);
inputs?.get("sig1")?.params.keyid; // "k1"

serializeSignatureInput({
  components: ["@method", "@target-uri"],
  params: { created: 1700000000, keyid: "k1" },
}); // '("@method" "@target-uri");created=1700000000;keyid="k1"'
```

- **`parseSignatureInput(field)`** reads the field into its signatures, by
  label, in the order sent: each with its `components`, its `params`
  (`created`, `expires`, `nonce`, `keyid`, `alg`, `tag`) and `value`, the
  member as `@signature-params` holds it. Parameters keep the order they were
  sent in, and an unknown parameter stays in `value`: re-ordering them
  breaks the signature. It answers `undefined` for a field that does not
  parse, a parameter of the wrong type, a label given twice, more than four
  signatures, or more than 8,192 characters.
- **`serializeSignatureInput({ components, params })`** writes one member's
  value, without its label; the field is `sig1=` and that. Parameters are
  written in the order of `params`' keys. It throws a `TypeError` for a
  component name that is not in lower case, a component listed twice, a
  time that is not a whole, positive number of seconds, or a string with a
  character other than printable ASCII.
- **A label carries no meaning.** A proxy may rename it. To tell several
  signatures apart, give each a `tag`.

## Content-Digest

```ts
import { contentDigest } from "@bunnery/signatures";

await contentDigest('{"hello": "world"}\n'); // "sha-256=:RK/0qy18MlBSVnWgjwz6lZEWjP/lF5HF9bvEF8FabDg=:"
await contentDigest(bytes, "sha-512");
```

- **`contentDigest(body, algorithm?)`** is the `Content-Digest` field value
  of the body: `"sha-256"` (the default) or `"sha-512"`, the two algorithms
  RFC 9530 lists as active. Others, such as `md5`, are refused: they must not
  be used where a digest is signed.
- **The digest is of the bytes as sent.** With a content coding such as
  gzip, it is of the coded bytes. A string is its UTF-8 bytes.
- `fetch` neither adds nor checks the field: set it yourself, and cover it
  in the signature so the body cannot be changed.

## JWK thumbprints

```ts
import { jwkThumbprint } from "@bunnery/signatures";

await jwkThumbprint(await crypto.subtle.exportKey("jwk", keyPair.publicKey));
// 43 characters of base64url
```

- **`jwkThumbprint(jwk)`** is a key's SHA-256 thumbprint (RFC 7638): its
  fingerprint, the same for the public and the private half. It is what a
  DPoP-bound token's `cnf.jkt` holds, and it can serve as a registered key's
  id. Keys of type `OKP` (Ed25519), `EC` and `RSA`; other members, such as
  `alg` and `kid`, do not count.
- **Do not hash the JSON yourself.** Only the required members count, in
  alphabetical order, without whitespace; `JSON.stringify` of the key gives
  another value.

## Limits

- **Components with parameters** (`"content-type";sf`, `"@query-param";name="id"`)
  are not supported: `parseSignatureInput()` answers `undefined` for a field
  with one, and `signatureBase()` throws for `@query-param`.
- **Requests only**: there is no `@status`, which only a response has.
- **A Structured Fields decimal** is not read: no field here holds one.
- **Two signature algorithms**, `ed25519` and `hmac-sha256`; RSA and ECDSA
  request signatures are not made or checked. DPoP proofs and client
  assertions are `EdDSA` (Ed25519) or `ES256` (P-256) only.
- **One signature checked per request**: the one `tag` picks, or the only
  one.

## What it exports

| Entry | Runs in | What |
|---|---|---|
| `@bunnery/signatures` | a browser, Bun | `signRequest`, `createDpopProof`, `createClientAssertion`, `signatureBase`, `parseSignatureInput`, `serializeSignatureInput`, `contentDigest`, `jwkThumbprint`; the types `SignRequestOptions`, `DpopProofOptions`, `ClientAssertionOptions`, `ReplayStore`, `SignatureInput`, `SignatureParams`, `SignedMessage`, `ThumbprintJwk` |
| `@bunnery/signatures/client` | a browser, Bun | `signRequests`, `dpop`, `withContentDigest`; the types `SignRequestsOptions`, `DpopOptions`, `WithContentDigestOptions` |
| `@bunnery/signatures/server` | Bun | `verifyRequestSignature`, `verifyContentDigest`, `verifyDpopProof`, `verifyClientAssertion`, `memoryReplayStore`, `replayStore`; the types `VerifyRequestSignatureOptions`, `SignatureVerification`, `SignatureProblem`, `VerifyDpopProofOptions`, `DpopVerification`, `VerifyClientAssertionOptions`, `AssertionVerification`, `MemoryReplayStoreOptions`, `CounterCache` |

## Browser safety and tree-shaking

The root entry reaches no `node:*` or `bun` module and no other package, and
runs on WebCrypto. `./client` is browser-safe too, and imports only
`@bunnery/client`'s types. `./server` runs on `node:crypto`, synchronously,
and imports no other package. `package.json` declares `"sideEffects": false`, and a test
holds it true: an app that only digests a body bundles to under 1 KB, and
one that only adds a digest to a client's requests to under 2 KB.
