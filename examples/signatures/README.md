# `@bunnery/signatures` examples

Runnable examples for [`@bunnery/signatures`](../../packages/signatures):
signed HTTP requests (RFC 9421) with Ed25519 or a shared secret, every reason
a server refuses one, replay stores, DPoP proofs (RFC 9449), client
assertions (RFC 7523), the `@bunnery/client` middleware, and the pieces under
a signature: its base, `Signature-Input`, `Content-Digest` and JWK
thumbprints.

Each file is a script. Its opening comment says what it shows and how to run
it; its output narrates what happened, and the `✓` lines are assertions (a
failed one exits non-zero, so `run-all.ts` reports it).

```bash
cd examples/signatures
bun 01-signing/ed25519.ts          # start here
bun run-all.ts                     # every example; prints ok / skip / FAIL
bun run-all.ts 02 04               # only folders 02-* and 04-*
```

No install step, no account and no setting: the examples use the workspace
packages through the repo's root `node_modules`, and every key is made for
the run. Nothing is sent out: the servers are routers reached without a
socket. For a guard on a Nest app, see
[`examples/nest/20-signatures`](../nest/20-signatures).

### 01 — Signing

| File | Shows |
|---|---|
| [`ed25519.ts`](./01-signing/ed25519.ts) | `signRequest()` with an Ed25519 key: the components it covers and the `Content-Digest` it adds, `keyid`, a 60-second lifetime and a nonce read back with `parseSignatureInput()`; the `tag`, `components`, `label`, `lifetime`, `nonce` and `now` options, checked by the server with its own `tag`, `components` and `now`; the `TypeError`s (a body without a `Content-Type`, a label already there, a covered field missing, a key that does not suit `alg`) and the `RangeError` for a lifetime past 300 |
| [`hmac.ts`](./01-signing/hmac.ts) | `alg: "hmac-sha256"`: the secret's bytes and a non-extractable HMAC `CryptoKey` on the client, the bytes and a secret `KeyObject` on the server; another secret `signature-invalid`, a 16-byte secret's `RangeError`, an Ed25519 key for an HMAC signature `signature-unknown-key` |

### 02 — Verifying

| File | Shows |
|---|---|
| [`refusals.ts`](./02-verifying/refusals.ts) | Every refusal of `verifyRequestSignature()` in the order its checks run (`missing`, `malformed`, `components`, `algorithm`, `window`, `unknown-key`, `invalid`, `digest`); two signatures on one request picked by `tag`; `maxLifetime`, `skew` and `now`; and `result.base` beside the client's `signatureBase()`, where the one line that differs is the URL checked behind a proxy |
| [`router.ts`](./02-verifying/router.ts) | Signed webhooks on a @bunnery/common router behind a proxy: `req.buffer`, `req.headersObj` and the public origin before `req.originalUrl`; the nonce claimed for `nonceTtlMs` and a copy refused as `signature-replay`; `memoryReplayStore({ max })` full and answered 503, never let through; `replayStore(cache)` on @bunnery/cache shared by two instances, where a store each would have let the copy through |

### 03 — Tokens

| File | Shows |
|---|---|
| [`dpop.ts`](./03-tokens/dpop.ts) | `createDpopProof()` without a token at the token endpoint, its `jkt` equal to `jwkThumbprint()`; at the API a proof bound to the token and checked with `jkt`, its `jti` claimed once, a query left out of `htu`; a thief's own key `dpop-key-mismatch`, another method, another token and a proof past `maxAge` `dpop-proof-invalid`; a P-256 key pair (`ES256`) |
| [`client-assertion.ts`](./03-tokens/client-assertion.ts) | `createClientAssertion()` in a token request's form, its `iss`, `sub`, `aud` and 60-second `exp`; `verifyClientAssertion()` with two registered keys while the client moves to a new one, the `jti` claimed once; another audience, another client, an expired assertion and an unregistered key refused with a `reason`; a lifetime past 300's `RangeError` |

### 04 — The client

| File | Shows |
|---|---|
| [`middleware.ts`](./04-client/middleware.ts) | `dpop({ key })` then `signRequests()` (last) on a `@bunnery/client` client that retries a 503: each attempt with its own nonce and proof, the bearer token sent as `DPoP <token>`, both covered by the signature; a middleware after `signRequests()` that changes the URL, refused as `signature-invalid`; `withContentDigest({ algorithm: "sha-512" })` for a client that does not sign, and `verifyContentDigest()` on the server |

### 05 — Fields and bundles

| File | Shows |
|---|---|
| [`base-and-fields.ts`](./05-fields/base-and-fields.ts) | `signatureBase()` with `@authority` (lower case, no default port), `@path`, `@query` and a field sent twice, and its refusals; `parseSignatureInput()` keeping the order of parameters, answering `undefined` for what it cannot read; `serializeSignatureInput()` and its `TypeError`s; `contentDigest()` against RFC 9530's example, sha-512, md5 refused; `verifyContentDigest()`; `jwkThumbprint()` against RFC 7638's example, unlike a hash of `JSON.stringify`, and the same for a key's two halves |
| [`browser-bundle.ts`](./05-fields/browser-bundle.ts) | `Bun.build` with `target: "browser"` of a page that signs (`signRequest`, `signRequests`): no `node:` module and no verifier in it; a page that only digests a body, under 1 KB; the built bundle run and its signature accepted by the server |
