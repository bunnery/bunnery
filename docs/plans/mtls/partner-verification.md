# Partner and client verification: a built-in middleware

**Status: approved by the maintainer on 2026-12-24 (the 32 proposals, the type
names and behaviours of P1–P3, those P4–P6 added, and the engine warning hook
for 4.4.0); being built for 4.4.0, each PR its own, merged when gated.** PR-P1
(the `@bunnery/signatures` scaffold, the Structured Fields subset, the
signature base, `Content-Digest`, JWK thumbprints and the RFC vectors), PR-P2
(signing, verifying, DPoP, client assertions, the replay stores), PR-P3
(`./client`), the package's site section, PR-P4 (@bunnery/security's
`./partners`: the client policy and its rules, the floor,
`partnerVerification().requests()` in the §7.2 order, its problems and
challenges; certificate binding behind a stub of `./mtls` until that lands),
PR-P5 (the token endpoint: `authenticateClient`, `tokenEndpoint(issue)`, the
three methods, DPoP at issuance, `issueClientSecret`), PR-P6 (the store-backed
registry: `partnerRegistry`, the `partnerClient` and `partnerSettings`
documents, sealed HMAC secrets, following the change feed,
`rotateCredentials`, the unreadable-secret handling) and PR-P6b (the engine's
`reportWarning()` and the `partners.sealed-unreadable` warning, which the
registry raises and an agent's heartbeat carries) are built. A sub-plan of the
[mTLS plan](README.md): it builds on that plan's `./mtls` subpath of
@bunnery/common, and it is where that plan's follow-up, RFC 9421 message
signing, gets planned (its §10 Q15). Its probes are [`evidence/20-*.ts` to
`evidence/26-*.ts`](evidence/README.md#partner-verification-probes-2026-12-24),
beside the parent's.

**Marks**, as the parent plan uses them:

- **[M]** measured here, by a probe in [`evidence/`](evidence/README.md) (output pasted).
- **[V]** verified in a document or in source (RFC section, link or path given).
- **[R]** reported by a production integration: an application that verifies
  partners' calls on Bun with NestJS on @bunnery/nest, whose anonymised design
  notes this plan follows. Nothing from it is measured here unless also marked
  [M].
- **[U]** untested.

Bun under test: `1.5.0+9749a871a`, Linux x86_64. RFC texts read from
`https://www.rfc-editor.org/rfc/rfc<N>.txt` on 2026-12-24 (RFC 9421, 9530,
9449, 7523, 7521, 8705, 7638, 6749), and the errata pages of RFC 9421 and 9530.

**The parent's decisions this plan takes as given** (the maintainer accepted
all of the mTLS plan's §10 proposals on 2026-12-24): `@bunnery/common/mtls`;
`clientCertificate(req)` with no `BunRequest` change, and Nest's
`@ClientCertificate()`; `forwardedClientCertificate({ proxies })` with its own
proxy list; 400 `client-certificate-malformed` for a malformed header from a
trusted proxy; `normalizeThumbprint`, `thumbprintOf`, `certificateBound` (the
RFC 8705 helper, in @bunnery/common); the `x5t#S256:<43 base64url>` format;
RFC 9421 as a follow-up, which this is.

---

## 1. Summary

A partner (a company, a system) calls our API through one or more OAuth
clients. Each client has a policy of **four independent settings** [R]:

1. **Client authentication** at the token endpoint: a server-made secret, a
   `private_key_jwt` assertion (RFC 7523), or `tls_client_auth` (RFC 8705, a
   registered certificate thumbprint).
2. **Request signing** on each API call: off, `hmac-sha256` or `ed25519`
   (RFC 9421), with the body covered by `Content-Digest` (RFC 9530).
3. **Token binding**: none, the certificate (`cnf.x5t#S256`, RFC 8705) or a
   DPoP key (`cnf.jkt`, RFC 9449).
4. **An IP allowlist**: addresses and ranges; empty means any; never the only
   proof.

The policy is read **from a callback on every call**, so a change (a revoked
client, a new key) applies on the next call on every instance [R]. Around the
four settings:

- a **fixed order of checks**, each failure with its own problem code (§7);
- a **pluggable nonce and `jti` store**, so a signature, an assertion or a
  DPoP proof is used once (§10);
- a **trusted-proxy list** that must be given before any forwarded header
  (`X-Forwarded-For`, the certificate header) is read (§11);
- **overlap rotation** with public key ids, so an old and a new credential are
  live together for a set time (§12);
- a **production floor**: a copied bearer token alone is never enough (§6.3).

**Where it goes** (§13, Q1–Q4):

- **The standards** (RFC 9421 signature bases, RFC 9530 digests, RFC 9449
  proofs, RFC 7523 assertions, RFC 7638 thumbprints, a small compact JWS) in a
  **new zero-dependency package**, proposed `@bunnery/signatures`, shaped like
  @bunnery/encryption: a browser-safe root on WebCrypto that **makes** signatures
  and proofs, a `./server` on `node:crypto` that **verifies** them
  synchronously, and a `./client` middleware for @bunnery/client. Both sides
  build the signature base with one function, so they cannot drift.
- **The middleware and the registry** in **@bunnery/security, a new
  `./partners` subpath**. It reuses what @bunnery/security already has: the
  durable store and its change feed, sealing for HMAC secrets at rest, the CIDR
  trie, analytics events and counters, alerts, the control plane with audit
  and two-person approval, and the `/security` UI later.
- **Certificates** from the parent's `@bunnery/common/mtls`
  (`clientCertificate(req)`, `certificateBound`, `normalizeThumbprint`).
- **Nest** through @bunnery/nest's existing `./security` entry: a guard, a
  parameter decorator and a route decorator.

The PRs are in §14: ten, from S to L, about 7,000 lines with tests, the UI
apart. The first three (the standards package) need nothing from the mTLS
build and can start now.

---

## 2. What exists today

### 2.1 In the repository

| What | Where | Note |
|---|---|---|
| Service identity: a token's SHA-256 compared in constant time against every verifier | `packages/security/lib/policy/types.ts:155-188`, `packages/security/lib/engine/identity.ts:59-74` (`verifyToken`) | The pattern for `client_secret`: compare against **all** live hashes so the time does not say which matched. |
| CIDR parsing and a CIDR trie | `packages/security/lib/ip/address.ts` (`parseCidr`, `isWholeFamilyRange`, `normalizeAddress`), `lib/ip/trie.ts` (`CidrTrie`) | The IP allowlist, compiled once per client. |
| The durable store: documents with revisions, compare-and-set, a change feed | `packages/security/lib/store/types.ts` (`DocKind`, `StoredDoc`, `changesSince`, `subscribe`) | New document kinds `partnerClient`, `partnerSettings` (§12.3). |
| Sealing secrets at rest, with key rotation and a typed failure | `packages/security/lib/sealing/fields.ts` (`DEFAULT_SEALED_FIELDS` at `:78`, `SealedFieldError` with `reason: "auth" \| "unknown-key" \| "malformed" \| "unsealed"`) | HMAC signing secrets must be readable to verify, so they are sealed, not hashed. |
| Analytics: per-minute counters, events, redaction | `packages/security/lib/analytics/` (`recorder.ts`, `ring.ts`) | Refusals recorded against the client and the address. |
| Alerts: threshold conditions grouped by a dimension, one open alert per key | `packages/security/lib/control/contract/alerts.ts:20-90`, `lib/control/alerts/types.ts:69-85` (`AlertRecord.key`: "an alert with the same key is not raised again while it is open") | No acknowledged state exists today [V: no such field or route]; "listed until acknowledged" [R] needs one (§12.5). |
| Anomaly memory per key: first value learned, a later one is the anomaly | `packages/security/lib/apikeys/watch.ts` (`ApiKeyWatch`) | The pattern for "a new address, not the first" [R]. |
| Two-person approval in the control plane | `packages/security/lib/control/options.ts:170` (`approvals: "off" \| "two-person"`) | The integration's "a production change needs a second admin" [R]. |
| Ed25519 signing with key ids, through a held key or a KMS hook | `packages/security/lib/control/signing.ts` (`BundleSigner`, `KEY_ID = /^[\w.-]{1,64}$/`) | The key id rule to reuse. |
| A replay store: `claim(id, ttlMs)` atomic across processes, memory and @bunnery/cache versions | `packages/encryption/lib/http/replay.ts` (`ReplayStore`, `memoryReplayStore`, `replayStore(cache)` over `increment`) | Exactly the nonce/`jti` store this plan needs (§10). |
| The precedent for a split package: browser-safe root on WebCrypto, `./server` on `node:crypto`, `./http`, `./client` | `packages/encryption/package.json` (exports `.`, `./client`, `./server`, `./http`; no dependency; @bunnery/client and @bunnery/common optional peers) | The shape proposed for `@bunnery/signatures`. |
| Trust proxy | `packages/common/lib/trustProxy.ts` (`compileTrustProxy`, `resolveClientAddress`, `TrustProxyFn`) | The client address behind trusted proxies (§11). |
| The received body's bytes | `packages/common/lib/BunRequest.ts:3755` (`buffer`), `:1920` (`rawBody`), `:3794` (`webRequest()`; `webRequestSource` says `"parsed"` when only a rebuilt copy is left) | `Content-Digest` needs the exact bytes (§8.4). |
| better-auth's OAuth helpers in the lock (1.7.27) | `node_modules/@better-auth/core/dist/oauth2/dpop.d.mts` (`verifyDpopProof`, `enforceDpopBinding`, `DpopReplayStore`, `deriveDpopJkt`), `client-assertion.d.mts` (`signPrivateKeyJwtClientAssertion`, `CLIENT_ASSERTION_TYPE`) | The client side of `private_key_jwt` and a DPoP verifier already exist there; probe 25 shows ours interoperates. |
| Nest guards over @bunnery/security and @bunnery/encryption | `packages/nest/lib/security/` (`SecurityGuard`, `SecurityRefusalException`), `packages/nest/lib/encryption/encryption.guard.ts` | Two refusal styles to choose from (§13.3, Q22). |

Nothing in `packages/*/lib` builds an RFC 9421 signature base, parses
`Signature-Input`, checks `Content-Digest`, or verifies a DPoP proof or a
client assertion (grep, 2026-12-24). The client certificate pieces
(`./mtls`) are being built now, under the parent plan.

### 2.2 In Bun 1.5.0 (probes)

**Probe 20: Ed25519, JWK and RFC 7638 thumbprints**
([`evidence/20-ed25519-jwk-thumbprint.ts`](evidence/20-ed25519-jwk-thumbprint.ts)) [M]:

```
ed25519 signature bytes: 64  verifies: true  tampered verifies: false
public JWK members: crv,kty,x  private JWK members: crv,d,kty,x
re-imported public key verifies: true
createPublicKey(private JWK): accepted (derives the public half: a DPoP verifier must refuse a jwk with d itself)
RFC 7638 §3.1 RSA thumbprint: NzbLsXh8uDCcd-6MNwXF4W_7noWXFZAfHkxZsRGC9Xs MATCHES the RFC
RFC 9449 §6.1 jkt: 0ZcOCORZNYy-DWpqq30jZyJGHTN0d2HglBV3uiguA4I MATCHES the RFC
negative control, JSON.stringify of the input as given: Hhh7Otu0kzbYYbaW4FsMunn9CKzHpDN_vh8kd1R183s (differs, as it must)
RFC 9421 B.1.4 PEM -> JWK x: JrQLj5P_89iXES9-vFgrIy29clF9CC_oPPsw3c5D0bs MATCHES the RFC's JWK
RFC 9421 B.1.4 private JWK imports, signs, PEM public verifies: true
rough, 5000 iterations: sign ~15.4 µs, verify ~61.0 µs, createPublicKey(jwk) ~0.7 µs
```

- `node:crypto` covers Ed25519 fully: generate, sign, verify, JWK in and out.
- A thumbprint is only right with the required members in order; the naive
  `JSON.stringify` gives another value (the control).
- **`createPublicKey` accepts a private JWK** and derives the public half. RFC
  9449 §4.3 step 7 says the proof's `jwk` must not contain a private key, so
  the verifier must check for `d` itself; Bun will not refuse it.

**Probe 21: HMAC, `timingSafeEqual`, `Bun.CryptoHasher`**
([`evidence/21-hmac-hashers.ts`](evidence/21-hmac-hashers.ts)) [M]:

```
timingSafeEqual(equal): true
timingSafeEqual(one bit off): false
timingSafeEqual(32 vs 31 bytes): threw ERR_CRYPTO_TIMING_SAFE_EQUAL_LENGTH - Input buffers must have the same byte length
CryptoHasher HMAC mode (new CryptoHasher('sha256', key)): present, equals createHmac
WebCrypto HMAC == createHmac: true  subtle.verify: true
rough per call (20,000 iterations each):
  createHmac sha256, signature base: ~0.63 µs
  CryptoHasher HMAC sha256, signature base: ~0.55 µs
  timingSafeEqual 32 bytes: ~0.04 µs
  createHash sha256, 1 KiB: ~1.15 µs
  Bun.SHA256.hash, 1 KiB: ~0.84 µs
  createHash sha256, 64 KiB: ~47.12 µs
  createHash sha512, 64 KiB: ~112.96 µs
  WebCrypto HMAC sign (awaited), signature base: ~10.40 µs
```

- **`timingSafeEqual` throws on unequal lengths.** A verifier must check the
  length first (a 32-byte HMAC; a 64-byte Ed25519 signature) and refuse as
  `signature-malformed`, not let the exception become a 500.
- The synchronous HMAC costs about 0.6 µs; the same through WebCrypto,
  awaited, about 10 µs. So the server side verifies on `node:crypto`,
  synchronously, and WebCrypto is for the browser-safe signer only (§15).
- On this machine SHA-512 is slower than SHA-256 for bodies (113 against
  47 µs at 64 KiB). Accept both; the client chooses.

**Probe 22: compact JWS for DPoP and assertions; the RFC 9449 example proofs**
([`evidence/22-jws-dpop-verify.ts`](evidence/22-jws-dpop-verify.ts)) [M]:

```
RFC 9449 Figure 5 (token request): typ=dpop+jwt alg=ES256 htm=POST htu=https://server.example.com/token iat=1562262616
  WebCrypto verifies: true  node:crypto (ieee-p1363) verifies: true  node:crypto default DER encoding: false  tampered: false
RFC 9449 Figure 13 (resource): typ=dpop+jwt alg=ES256 htm=GET htu=https://resource.example.org/protectedresource iat=1562262618
  WebCrypto verifies: true  node:crypto (ieee-p1363) verifies: true  node:crypto default DER encoding: false  tampered: false
RFC 9449 Figure 13 ath: fUHyO2r2Z3DZ53EsNrWBb0xWXoaNy59IiKCAqksmQEo MATCHES the proof's ath claim
  htu of https://Server.Example.COM:443/token?x=1#f -> https://server.example.com/token
  htu of http://server.example.com:80/a/./b/../token -> http://server.example.com/a/token
WebCrypto Ed25519: generateKey ok, signature 64 bytes, verify: true  exported jwk: OKP Ed25519
  node:crypto verifies the WebCrypto Ed25519 signature: true
non-extractable P-256 pair: public jwk exports: EC - private half refused
rough, 3000 iterations: ES256 verify WebCrypto (awaited) ~75.4 µs, node:crypto ~61.9 µs; EdDSA verify node:crypto ~63.7 µs; P-256 createPublicKey(jwk) ~2.3 µs
```

- The RFC's own proofs verify. Their ES256 signatures are randomised, so
  verification is the check that can be made.
- **ES256 in JWS is raw `r||s`.** `node:crypto` needs
  `dsaEncoding: "ieee-p1363"`; its default (DER) fails the same signature.
  That is a classic bug, and a test pins it.
- `new URL()` already lower-cases the host, drops the default port, removes
  dot segments, and `origin + pathname` drops query and fragment: RFC 9449
  §4.3's normalisation for `htu`.
- A browser can keep a non-extractable DPoP key and still export the public
  half for the `jwk` header, so the browser-safe proof maker works in
  WebCrypto alone.

**Probe 23: RFC 9421's own test vectors, by hand**
([`evidence/23-rfc9421-vectors.ts`](evidence/23-rfc9421-vectors.ts)) [M]. The strongest check: both
algorithms are deterministic, so a correct signature base must reproduce the
published signature byte for byte.

```
B.2.5 signature base:
  | "date": Tue, 20 Apr 2021 02:07:55 GMT
  | "@authority": example.com
  | "content-type": application/json
  | "@signature-params": ("date" "@authority" "content-type");created=1618884473;keyid="test-shared-secret"
B.2.5 HMAC computed == published: true
control: HMAC over SHA-256(base) instead of the base == published: false
B.2.6 signature base:
  | "date": Tue, 20 Apr 2021 02:07:55 GMT
  | "@method": POST
  | "@path": /foo
  | "@authority": example.com
  | "content-type": application/json
  | "content-length": 18
  | "@signature-params": ("date" "@method" "@path" "@authority" "content-type" "content-length");created=1618884473;keyid="test-key-ed25519"
B.2.6 published signature verifies: true
B.2.6 signature computed here == published: true
B.2.6 WebCrypto verifies: true
control: @path changed -> verifies: false
control: label inside @signature-params -> verifies: false
control: parameters re-ordered -> verifies: false
control: a covered field that is absent -> missing field x-missing
control: a component listed twice -> duplicate component @method
"@target-uri" from Bun's Request.url: https://example.com/foo?param=Value&Pet=dog
"@target-uri" of a request whose url Bun built from http://127.0.0.1:3000 (a proxy in front): http://127.0.0.1:3000/foo?param=Value&Pet=dog
```

- A hand-built base reproduces both vectors. The rules it rests on are in
  §3.1.
- The HMAC is applied to the base directly. Reading RFC 9421 §3.3.3 as
  "hash the base, then HMAC the digest" does not reproduce the vector (the
  control). Erratum 9395 (reported, not yet verified) proposes
  wording that says so [V: https://www.rfc-editor.org/errata/rfc9421].
- `@signature-params` is the `Signature-Input` member **as received**,
  without the label; re-serialising it in another parameter order breaks the
  signature (the control). So the verifier keeps the received text.

**Probe 24: RFC 9530 `Content-Digest`**
([`evidence/24-rfc9530-digest.ts`](evidence/24-rfc9530-digest.ts)) [M]:

```
RFC 9421 B.2 test-request Content-Digest: MATCHES
RFC 9530 B.1 (with the LF): MATCHES
  control, the same JSON without the LF: sha-256=:X48E9qOokqqrvdts8nOJRJN3OWDUoyWxBf7kbu9DBPE=: (differs, as it must)
RFC 9530 B.4, the hex bytes as printed: DIFFERS: sha-256=:MklYnI/SsUF/5X7enJ2TU+DFjodRObdKLFaPPLe/Kcw=:
  the printed bytes, brotli-decoded: does not decode (unexpected end of file)
  node:zlib brotli of the JSON + LF: 0b09807b2268656c6c6f223a2022776f726c64227d0a03 -> its sha-256 MATCHES the published digest
fetch with no Content-Digest -> server saw: {"cd":null,"te":null,"cl":"18","len":18}
fetch with Content-Digest   -> server saw: {"cd":"sha-512=:WZDP…Jwew==:","te":null,"cl":"18","len":18}
fetch streamed body          -> server saw: {"cd":"sha-512=:WZDP…Jwew==:","te":"chunked","cl":null,"len":18}
```

- The digest is over the bytes as sent: with a content coding, over the
  encoded bytes.
- RFC 9530 B.4's hex is wrong in its first two bytes; the published digest
  matches the real brotli encoding. That is reported erratum 8890
  [V: https://www.rfc-editor.org/errata/rfc9530]. A test fixture must not copy
  that hex.
- Bun's `fetch` neither adds nor changes `Content-Digest`, so a client
  middleware must add it.

**Probe 25: better-auth 1.7.27 interoperates**
([`evidence/25-better-auth-interop.ts`](evidence/25-better-auth-interop.ts)) [M]:

```
client assertion header: {"alg":"EdDSA","typ":"JWT","kid":"k1"}
client assertion claims: aud,exp,iat,iss,jti,sub  iss=sub=client_id: true  aud=token endpoint: true  lifetime s: 120  jti length: 36
EdDSA signature verifies on node:crypto: true
ES256 proof: better-auth verifies (query on the request URL ignored): jkt matches=true htu=https://api.example.test/partner/orders
  the same proof again: refused (invalid_dpop_proof: DPoP proof jti has already been used)
  a fresh proof for POST sent as GET: refused (invalid_dpop_proof: DPoP proof htm does not match the request method)
  a fresh proof with another access token: refused (invalid_dpop_proof: DPoP proof ath does not match the access token)
EdDSA proof: better-auth verifies (query on the request URL ignored): jkt matches=true htu=…
  (the same three refusals)
```

- A partner using better-auth's `private_key_jwt` signer gets an assertion our
  verifier can check, and a DPoP proof made on plain WebCrypto passes
  better-auth's verifier. So the formats line up both ways, and @bunnery/auth
  can hand our replay store to better-auth (§13.4).

**Probe 26: what `Bun.serve` gives a verifier to rebuild components from**
([`evidence/26-request-components.ts`](evidence/26-request-components.ts)), over a raw socket [M]:

```
Host names the public host: {"url":"http://api.example.test/orders?b=2&a=1","host":"api.example.test",…}
Host with a port and capitals: {"url":"http://api.example.test:8443/orders","host":"API.Example.TEST:8443",…}
a field twice, and padded: {…,"xa":"one, two","xb":"padded"}
percent-encoding, trailing slash: {"url":"http://x/a%2Fb/c%7e/?q=%41",…}
dot segments: {"url":"http://x/a/c","host":"x","pathname":"/a/c",…}
```

- `req.url` is built from `Host` and is always `http:` on a plain listener.
  Behind a TLS-terminating proxy, the scheme is wrong for `@target-uri`. So the
  verifier needs the **public origin** as configuration (§8.3), never from
  `X-Forwarded-Proto` or `Host` alone.
- A field sent twice is joined with `", "` and trimmed, which is RFC 9421
  §2.1's combination rule.
- Percent-encoding is kept as sent (RFC 9421 §2.2.6 wants the path before
  decoding). Bun removes dot segments; a signer that signs the raw
  `/a/./b/../c` fails. Rare, documented.
- Query order is kept, so a signer that re-orders the query between signing
  and sending fails; the integration's most common failure [R].

---

## 3. The standards, checked [V]

Each rule below was read in the RFC text. Short quotes are the RFC's words.

### 3.1 RFC 9421, HTTP Message Signatures

- **Signature base** (§2.5): one line per covered component, `"<name>": <value>`,
  joined by LF; the last line is `"@signature-params": <inner list>`; no
  trailing LF. "If the component identifier (including its parameters) has
  already been added to the signature base, produce an error." "If the field
  cannot be found in the message … produce an error." "Produce an error if
  the output string contains any non-ASCII characters." Probe 23 implements
  exactly these [M].
- **`@signature-params`** (§2.3): "REQUIRED as the last line of the signature
  base", and "MUST NOT be enumerated within the set of covered components".
  Its value is the inner list with parameters; on verification (§3.2 step 7)
  it is "the value of the Signature-Input field for this signature … Note that
  this does not include the signature's label".
- **Parameters** (§2.3): `created` ("UNIX timestamp … Integer … RECOMMENDED"),
  `expires`, `nonce` ("A random unique value … String"), `alg` (from the
  registry), `keyid` (String), `tag` ("An application-specific tag").
  None is required by the RFC.
- **Components used here:**
  - `@method` (§2.2.1);
  - `@target-uri`, "the target URI of the request … assembled from all
    available URI components, including the authority" (§2.2.2): the full
    URL as the client addressed it, so the **public** URL;
  - `@authority`, "the hostname is normalized to lowercase, and the default
    port is omitted" (§2.2.3);
  - `@path`, "before decoding any percent-encoded octets" (§2.2.6);
  - plain fields by lower-cased name (§2.1), several instances
    "concatenating the values using a single comma and a single space".
- **The fields** (§4.1, §4.2): `Signature-Input` and `Signature` are
  Dictionary structured fields keyed by the label. `Signature` members are
  Byte Sequences (`:base64:`). "The signature labels MUST be unique across all
  field values."
- **Verification** (§3.2): pick the signature by "the policy and configuration
  of the verifier"; a signature without a matching `Signature-Input` label is
  an error; an unknown or untrusted key "MUST fail"; the algorithm comes from
  configuration, the key or `alg`, and "If the algorithms are not the same,
  the verifier MUST fail".
- **Application requirements** (§3.2.1) are encouraged (required
  components, a maximum age, refusing past `expires`, nonce uniqueness, a
  required `tag`), and "signature verification MUST fail if the signature does
  not conform to the application's requirements". The production design's
  stricter rules are such requirements.
- **Algorithms:** `hmac-sha256` (§3.3.3) and `ed25519` (§3.3.6: "a 64-octet
  concatenation of R and S", "no prehash function") are the registry's
  identifiers, used as written in the production design.
- **Labels carry no meaning** (§7.2.5): "An intermediary is allowed to relabel
  an existing signature … applications should not put semantic meaning on the
  labels themselves." Use `tag` (§7.2.7).
- **Replay** (§7.2.2): `nonce` "to allow the verifier to detect replay", plus
  `created` and `expires` to limit a captured signature.
- **Downgrade** (§7.3.6): "the verifier needs to ensure that both the key
  material and the algorithm are appropriate", and an HMAC attempted with a
  public key as the secret is the example attack. So a key id names exactly
  one algorithm (§6.2, rule 6).
- **Symmetric keys** (§7.3.3): "a verifier is capable of generating a valid
  signature". So HMAC keys are server-made, sealed at rest, and Ed25519 is the
  recommended choice.
- **Oracles** (§8.3): balance "useful feedback to developers … without
  providing additional information to an attacker". That is §7.2's
  `uniformErrors` option.
- **A proxy can sign for the client** (Appendix B.3): a TLS-terminating proxy
  injects `Client-Cert` and signs it. A stronger alternative to trusting a
  proxy by its address; noted for later (Q30).

### 3.2 RFC 9530, Digest Fields

- **`Content-Digest`** (§2): a Dictionary; each key is an algorithm, each value
  "a Byte Sequence … of the byte output produced by the digest calculation",
  over "the actual message content". Several digests may be sent; "A recipient
  MAY ignore any or all digests".
- **Algorithms** (§7.2, Table 2): `sha-512` and `sha-256` are "Active"; `md5`,
  `sha`, `unixsum`, `unixcksum`, `adler`, `crc32c` are "Deprecated", which
  "MUST NOT be used in a potentially adversarial setting, for example, when
  signing Integrity fields' values for authenticity" (§5). So only the two
  active ones count.
- **With signatures** (§6.3): "A signature that protects Integrity fields but
  not other 'representation metadata' can expose the communication to
  tampering", for example `Content-Type`. Q13 proposes covering
  `content-type` too when there is a body.
- **Downgrade** (§6.6): "A receiver that depends on a digest for security will
  be vulnerable to attacks on the weakest algorithm it is willing to accept."
  So the verifier checks the digest it accepts and ignores the rest, but it
  must find at least one it accepts.
- **Resource exhaustion** (§6.7): implementations "can restrict … the size of
  content". The body cap of §8.4.

### 3.3 RFC 9449, DPoP

- **Proof header** (§4.2): `typ` "dpop+jwt"; `alg` asymmetric, "MUST NOT be
  none or an identifier for a symmetric algorithm"; `jwk` "MUST NOT contain a
  private key".
- **Proof claims** (§4.2): `jti` (at least 96 random bits, or a v4 UUID),
  `htm`, `htu` "without query and fragment parts", `iat`; with an access
  token, `ath` "the base64url encoding … of the SHA-256 hash of the ASCII
  encoding of the associated access token's value"; `nonce` only when the
  server provided one. Probe 22 reproduces the example's `ath` [M].
- **Checks** (§4.3), in short: one `DPoP` header; one well-formed JWT; the
  claims; `typ`; `alg` acceptable; the signature with the embedded `jwk`; no
  private key; `htm` and `htu` match ("ignoring any query and fragment
  parts"); a server nonce if one was provided; `iat` "within an acceptable
  window"; with a token, `ath` and the key bound to the token. Servers
  "SHOULD employ syntax-based normalization … and scheme-based normalization"
  for `htu`.
- **Binding** (§6.1): `cnf.jkt` is "the base64url encoding … of the JWK SHA-256
  Thumbprint (according to [RFC7638]) of the DPoP public key". Probe 20
  reproduces the example's `jkt` [M].
- **Token endpoint** (§5): an invalid proof gets "an error response per
  Section 5.2 of [RFC6749] with invalid_dpop_proof" (so 400, the RFC 6749
  default), and a bound token's response "MUST" carry `token_type` `DPoP`.
- **Resource access** (§7.1): the `DPoP` authentication scheme
  (`Authorization: DPoP <token>`); a server "MUST NOT grant access to the
  resource unless all checks are successful"; failures are 401 with
  `WWW-Authenticate: DPoP`, an `error` (`invalid_token`, `invalid_dpop_proof`,
  `use_dpop_nonce`) and "An algs parameter SHOULD be included".
- **Downgrade to Bearer** (§7.2): "such a protected resource MUST reject a
  DPoP-bound access token received as a bearer token".
- **Server nonces** (§8, §9): optional; the resource server answers 401 with
  `WWW-Authenticate: DPoP error="use_dpop_nonce"` and `DPoP-Nonce`. Not in the
  production design; a follow-up (Q27).
- **Replay** (§11.1): "servers MUST only accept DPoP proofs for a limited time
  after their creation"; servers "can store the jti value"; "reject DPoP proof
  JWTs with unnecessarily large jti values or store only a hash thereof".
- **Algorithms** (§11.6): "only asymmetric digital signature algorithms …
  that are deemed secure", never `none`.

### 3.4 RFC 7523 and RFC 7521, JWT client assertions

- **Parameters** (RFC 7523 §2.2): `client_assertion_type` is
  "urn:ietf:params:oauth:client-assertion-type:jwt-bearer"; `client_assertion`
  "MUST NOT contain more than one JWT".
- **Claims** (RFC 7523 §3):
  - `iss` "MUST" be present (RFC 7521 §5.2: "If an assertion is self-issued,
    the Issuer MUST be the value of the client's 'client_id'");
  - `sub` "For client authentication, the subject MUST be the 'client_id'";
  - `aud` "MUST" identify the authorization server; "The token endpoint URL …
    MAY be used"; "MUST reject any JWT that does not contain its own identity
    as the intended audience";
  - `exp` "MUST" be present, "subject to allowable clock skew", and "may reject
    JWTs with an 'exp' claim value that is unreasonably far in the future";
  - `jti` "MAY", and the server "MAY ensure that JWTs are not replayed".
- **Failure** (RFC 7523 §3.2): "The value of the 'error' parameter MUST be the
  'invalid_client' error code."
- **One method per request** (RFC 6749 §2.3): "The client MUST NOT use more
  than one authentication method in each request." The production rule
  "others refused even if valid" [R] follows from it.
- **401** (RFC 6749 §5.2, `invalid_client`): "If the client attempted to
  authenticate via the 'Authorization' request header field, the
  authorization server MUST respond with an HTTP 401 … and include the
  'WWW-Authenticate' response header field".

### 3.5 RFC 8705, mutual-TLS client authentication and bound tokens

- **`tls_client_auth`** (§2.1, the PKI method) "relies on a validated
  certificate chain … and a single subject distinguished name (DN) or a single
  subject alternative name (SAN) to authenticate the client". It matches a
  **subject**, not a certificate.
- **`self_signed_tls_client_auth`** (§2.2): "the client is successfully
  authenticated if the certificate that it presented during the handshake
  matches one of the certificates configured or registered for that particular
  client". This is the one that pins a certificate.
- **Failure** (§2): no certificate, or one that "doesn't match that which is
  expected for the given 'client_id'", gets `invalid_client`.
- **`client_id`** (§2): "the client MUST include the 'client_id' parameter".
- **Bound tokens** (§3.1): `cnf` with `x5t#S256`, "a base64url-encoded …
  SHA-256 … hash … of the DER encoding", which "MUST omit all trailing pad '='
  characters" (the parent's 43-character format).
- **Resource server** (§3): "MUST verify that the certificate matches the
  certificate associated with the access token. If they do not match, the
  resource access attempt MUST be rejected with an error, per [RFC6750], using
  an HTTP 401 status code and the 'invalid_token' error code."
- **Rotation** (§6.3): "access tokens are invalidated when a client updates the
  certificate", handled like an expired token. The integration sees exactly
  that [R].
- **TLS termination** (§6.5): how the proxy passes the certificate "is out of
  scope", which is what the parent's `forwardedClientCertificate` fills.

### 3.6 RFC 7638, JWK thumbprints

- Only the required members, in lexicographic order, no whitespace (§3,
  §3.2): RSA `e,kty,n`; EC `crv,kty,x,y`; (OKP `crv,kty,x`, from RFC 8037).
  The example value `NzbLsXh8uDCcd-6MNwXF4W_7noWXFZAfHkxZsRGC9Xs` is reproduced
  by probe 20 [M].
- A private key's thumbprint is its public key's (§3.2.1). So a registered
  public key can use its thumbprint as its key id (Q20).

### 3.7 Where the production design and the RFCs differ

| # | Point | Production design [R] | RFC [V] | This plan |
|---|---|---|---|---|
| 1 | Choosing the signature | the label `request` | labels carry no meaning; an intermediary may relabel (RFC 9421 §7.2.5); use `tag` (§7.2.7) | select by `tag` when the policy names one; otherwise the only signature present; the label is never read (Q10) |
| 2 | Required parameters | `created`, `expires`, `nonce`, `keyid`, `alg` (= the policy) | none required; `created` recommended (§2.3); `alg` must agree when given in several places (§3.2 step 6.5); runtime `alg` discouraged (§7.3.6) | `created`, `expires`, `nonce`, `keyid` required; `alg` optional but must equal the policy when present (Q11) |
| 3 | Window | ≤ 5 minutes between `created` and `expires`, 30 s skew; nonces kept 10 minutes | no figure; an application requirement (§3.2.1) | the same defaults (Q12) |
| 4 | HMAC name, Ed25519 name | `hmac-sha256`, `ed25519` | the registry's `hmac-sha256`, `ed25519` (§3.3.3, §3.3.6) | the same. DPoP and assertions use JOSE names (`EdDSA`, `ES256`); the two families are never mixed |
| 5 | HMAC construction | not stated | §3.3.3's wording can be read as a prehash; the vector needs direct HMAC (probe 23 [M]; erratum 9395, reported) | direct HMAC, with the vector as a test |
| 6 | `tls_client_auth` | a SHA-256 thumbprint registered to the client | RFC 8705's `tls_client_auth` matches a subject DN or SAN on a validated chain (§2.1); pinning a certificate is `self_signed_tls_client_auth` (§2.2) | thumbprint pinning, as the integration runs it (stricter than §2.1), named `tls_client_auth` because the chain is validated at the gateway; subject or SAN matching left out (the integration rejected it [R]); any published metadata says which (Q9) |
| 7 | Assertion `aud` | the token endpoint URL exactly | must identify the server; the token endpoint URL MAY be used (RFC 7523 §3) | the token endpoint URL, plus an optional issuer identifier (Q14) |
| 8 | Assertion `jti` | single use | MAY (RFC 7523 §3) | single use (stricter, allowed) |
| 9 | DPoP failures at the token endpoint | "401 DPoP problems" | `invalid_dpop_proof` as an RFC 6749 §5.2 error, so 400 (RFC 9449 §5) | 400 at the token endpoint; 401 with `WWW-Authenticate: DPoP` on API calls (Q16) |
| 10 | Certificate-binding mismatch | 401 | 401 with `invalid_token` (RFC 8705 §3) | 401 problem+json plus `WWW-Authenticate: Bearer error="invalid_token"` |
| 11 | Digest algorithms | not stated | only `sha-256` and `sha-512` active; deprecated ones MUST NOT be used for authenticity (RFC 9530 §5, §7.2) | those two only |
| 12 | DPoP algorithms | EdDSA, ES256 | any secure asymmetric one (RFC 9449 §11.6) | EdDSA and ES256 (better-auth also accepts ES512, PS256, RS256) (Q26) |
| 13 | DPoP server nonces | not used | optional (RFC 9449 §8, §9) | a follow-up (Q27) |

---

## 4. What a production integration learned [R]

Reported, not measured here. Where a probe here checked a point, it says so.

- **Kept:** the four settings per client, read from the database on every
  call; an ordered set of checks with specific failure texts; every refusal
  recorded against the client with its address; two alerts.
- **Rejected:**
  - mTLS through a proxy as the **only** mode: too heavy (optional against
    required certificates, header formats);
  - verifying in the proxy with scripts: too slow;
  - subject or SAN allowlists: thumbprints are exact, and rotation registers
    the new one beside the old;
  - bare API keys.
- **Gateway settings are global** and kept in the database with an admin
  screen, re-read every 30 s: mTLS on or off, the certificate header's name, up
  to 20 gateway addresses or ranges. **Only these may set `X-Forwarded-For` or
  the certificate header.** A production change needs a second admin. Turning
  mTLS off is refused while a partner uses it.
- **Surprises:**
  - Forwarded headers from a non-gateway let a caller claim any address or
    certificate. The parent plan's proxy check, and §11 here, close that.
  - "mTLS on" must be **verify optional** at the proxy (nginx
    `ssl_verify_client optional`, HAProxy `verify optional`), or partners
    without certificates fail the handshake.
  - **Most signature failures are `@target-uri`**: the partner must sign the
    **public** URL; a trailing slash or a re-ordered query breaks it. The docs
    tell partners to print their signature base. Probe 26 shows why the
    server side needs the public origin configured [M].
  - Request signing and event (webhook) signing are kept apart: different
    keys and labels, and events kept as evidence.
- **Rotation:** server-made secrets have Issue, Rotate and Revoke (admin,
  audited with a reason); Rotate keeps the old one valid for an overlap of 1, 7
  or 30 days; public key ids let both be live. Partner keys and certificates
  are registered beside the old one, whose end time is then set. DPoP keys are
  never registered. If the key that seals secrets at rest is lost, the system
  logs which sealed HMAC secrets cannot be read.
- **Failure answers:** at the token endpoint, 401 `invalid_client` with a
  specific `error_description` ("Unknown client.", the secret missing or not
  valid, "assertion not valid: <why>", "jti already used", "may not call from
  this address", "certificate missing or not registered"). On API calls, 401
  "The request signature is not valid (<problem>)." with the problems
  `missing`, `malformed`, `components`, `algorithm`, `window`, `unknown_key`,
  `digest`, `invalid`, `replay` (a nonce reused within 10 minutes); 401 for DPoP
  problems and for tokens issued before DPoP was required; 403 for the
  allowlist.
- **Alerts:** a new address (not the first one); 5 failures in 10 minutes,
  de-duplicated for 10 minutes and listed until acknowledged.

---

## 5. Proposed design: the shape

Every public name below is a proposal; §20 lists them as questions.

Two entry points share one registry and one store set:

```ts
import { partnerVerification } from "@bunnery/security/partners";
import { replayStore } from "@bunnery/signatures/server";

const partners = partnerVerification({
  clients: (clientId) => registry.get(clientId),   // PartnerClient | undefined, sync or async, read on every call
  token: (req) => verifyAccessToken(req),           // the app's token check: { clientId, confirmation, issuedAt, scheme } | undefined
  publicOrigin: "https://api.example.com",          // what partners sign: @target-uri, @authority, DPoP htu
  tokenEndpoint: "https://api.example.com/oauth/token",
  proxies: ["10.0.0.0/8"],                          // the only peers whose X-Forwarded-For (and certificate header) count
  replay: replayStore(cache),                       // nonces and jti, shared across instances
  security,                                         // optional: the createSecurity engine, for events, counters and alerts
});

// The token endpoint: client authentication, then the app mints the token.
app.post("/oauth/token", partners.tokenEndpoint(async ({ client, confirmation, tokenType }) => {
  const access_token = await mint({ sub: client.id, cnf: confirmation });  // the app's signer
  return { access_token, token_type: tokenType, expires_in: 600 };
}));

// Every API call: the ordered checks of §7.2.
app.use("/partner", partners.requests());
app.get("/partner/orders", (req, res) => res.json(listOrders(partnerOf(req)!.client.id)));
```

- **The token endpoint stays the app's.** `tokenEndpoint(issue)` runs §7.1,
  answers refusals in RFC 6749's JSON form, and hands `issue` the client, the
  confirmation to embed (`{ "x5t#S256" }` or `{ jkt }`) and the token type.
  `authenticateClient(req)` is the same without the wrapper. bunnery does not
  mint tokens in v1 (Q5).
- **Token verification stays the app's.** `token(req)` returns what the
  token says (the app verifies its own JWTs or opaque tokens). The middleware
  enforces what the policy and the token's `cnf` require (Q6).
- **`partnerOf(req)`** reads the verified result, like the parent's
  `clientCertificate(req)`: `{ client, keyId, address, binding }` or
  `undefined`. A function, not a `BunRequest` member.

---

## 6. The per-client policy, and the registry

### 6.1 The type

```ts
/** A credential that can overlap with its successor. */
interface Live {
  /** Public, shown in the UI and in logs; unique within the client. `[\w.-]{1,64}`. */
  readonly keyId: string;
  /** Epoch ms; not accepted before. Default: always. */
  readonly notBefore?: number;
  /** Epoch ms; the end of an overlap. Default: until removed. */
  readonly notAfter?: number;
}

export interface PartnerClient {
  /** The OAuth client_id. */
  readonly id: string;
  /** The partner it belongs to; several clients may share one. Refusals and alerts are grouped by it too. */
  readonly partner?: string;
  /** A client or partner switched off answers `client-inactive` at once, even to a live token. */
  readonly active: boolean;
  /** Changes on every write; the compiled policy is cached by (id, revision). */
  readonly revision: number | string;

  /** 1. Client authentication at the token endpoint: exactly one method. */
  readonly clientAuth:
    | { readonly method: "client_secret"; readonly secrets: readonly (Live & { readonly sha256: string })[] }
    | { readonly method: "private_key_jwt"; readonly keys: readonly (Live & { readonly jwk: Ed25519PublicJwk })[] }
    | { readonly method: "tls_client_auth"; readonly thumbprints: readonly (Live & { readonly thumbprint: string })[] };

  /** 2. Request signing on API calls (RFC 9421). */
  readonly requestSigning:
    | { readonly alg: "off" }
    | { readonly alg: "hmac-sha256"; readonly secrets: readonly (Live & { readonly secret: Uint8Array })[]; readonly tag?: string; readonly components?: readonly string[] }
    | { readonly alg: "ed25519"; readonly keys: readonly (Live & { readonly jwk: Ed25519PublicJwk })[]; readonly tag?: string; readonly components?: readonly string[] };

  /** 3. Token binding. `since`: tokens issued before it are refused once binding is required. */
  readonly tokenBinding: { readonly mode: "none" | "certificate" | "dpop"; readonly since?: number };

  /** 4. Addresses and ranges allowed to call; empty means any. Never the only proof. */
  readonly ipAllowlist: readonly string[];
}
```

- `client_secret.sha256` is the SHA-256 of a 32-byte random secret, as the
  service identity verifier stores it (`sha256:<hex>`). A random 256-bit secret
  needs no slow hash.
- An HMAC signing `secret` is the secret itself: verifying an HMAC needs it.
  At rest it is sealed (§12.3). It never reaches a log or an API answer.
- Public keys are Ed25519 only in v1, as JWKs without `d` (probe 20 shows Bun
  would accept one with `d`).
- Thumbprints are stored normalised by the parent's `normalizeThumbprint` (43
  base64url characters).
- `components` adds required components to the default set (§8.2), for
  example `authorization` to tie the signature to the token.

### 6.2 Coherence rules (the registry refuses)

A policy is checked when it is written (the store, the control plane) and
again when the callback hands it over, so an app's own callback cannot bypass
them. Each failure is a `ConfigError` naming the client and the rule.

1. Certificate binding needs `tls_client_auth` [R]: the token endpoint must
   have seen the certificate to bind to it.
2. Each method needs a live credential: `client_secret` a secret,
   `private_key_jwt` and `ed25519` a key [R], `hmac-sha256` a secret,
   `tls_client_auth` a thumbprint.
3. Key ids unique within the client, `[\w.-]{1,64}` (the bundle signer's
   rule).
4. Public keys: Ed25519 JWKs, no `d`, the right length.
5. HMAC secrets at least 32 bytes, and made by the server (§12.1).
6. A key id names one algorithm. Changing `requestSigning.alg` needs new key
   ids (RFC 9421 §7.3.6).
7. `ipAllowlist` entries parse as an address or a range; a whole-family range
   (`0.0.0.0/0`, `::/0`) is refused, because it means "any" while looking like
   a restriction.
8. At most 3 live credentials of a kind, and `notAfter` at most 30 days ahead
   when a successor exists, so an overlap stays an overlap.
9. **The floor** (§6.3).
10. A client using `tls_client_auth` or certificate binding while the app has
    no certificate source (`forwardedClientCertificate` or a verifying
    listener) is refused at start in production, and warned about otherwise.

### 6.3 The production floor

At least one of these is on: `tls_client_auth`, request signing, DPoP
binding [R]. A client with a secret and nothing else would let a copied
bearer token through alone. The IP allowlist does not count: an address is
never the only proof [R].

- `floor: "production"` (proposed default): enforced when `NODE_ENV` is
  `production`, read once at setup; `"always"`; `"off"`.
- A client below the floor in production is refused at the registry, and, if a
  callback still hands one over, refused on the call with `client-below-floor`
  and an error log naming it.

### 6.4 The callback, and "a change applies on the next call"

- `clients(id)` runs on every call. The middleware compiles each policy once
  per `(id, revision)`: keys imported as `KeyObject`s, secrets as `Buffer`s,
  thumbprints in a `Set`, the allowlist in a `CidrTrie`, live windows as
  numbers. A bounded map holds the compiled policies (1,024, least recently
  used). The hit path is a map lookup and a revision compare.
- **The store-backed registry** (`partnerRegistry({ store })`, PR-P6) keeps the
  documents in memory and follows the store's change feed, so a write applies
  within the feed's delay; on a polling store, at most 30 s, the integration's
  figure [R] (Q19).

---

## 7. The order of checks, and the problem codes

The order puts cheap, stateless checks first, the cryptography next, and the
**stateful claims (nonce, `jti`) last**, after the signature verified, so a
forged request cannot fill the replay store.

### 7.1 At the token endpoint (`authenticateClient`)

Refusals are RFC 6749 §5.2 JSON (`{ "error", "error_description" }`) with
`Cache-Control: no-store`. The `reason` is recorded, not sent.

| # | Check | Status | `error` | `error_description` (default) | Recorded `reason` |
|---|---|---|---|---|---|
| 1 | `client_id` present, and exactly one method presented (RFC 6749 §2.3; RFC 8705 §2) | 401 | `invalid_client` | "Exactly one client authentication method is allowed." | `client-auth-ambiguous` |
| 2 | Client exists and is active, and so is its partner [R] | 401 | `invalid_client` | "Unknown client." | `client-unknown`, `client-inactive` |
| 3 | The floor (§6.3) | 401 | `invalid_client` | "Client authentication failed." | `client-below-floor` |
| 4 | IP allowlist [R] | 401 | `invalid_client` | "This client may not call from this address." | `address-not-allowed` |
| 5 | The one configured method; any other refused even if valid [R] | 401 | `invalid_client` | "This client must authenticate with <method>." | `client-method-not-allowed` |
| 5a | `client_secret` (HTTP Basic or form): compared in constant time against every live hash | 401 | `invalid_client` | "The client secret is missing or not valid." | `client-secret-invalid` |
| 5b | `private_key_jwt`: the assertion type; one JWT; `alg` `EdDSA`; `kid` names a live key (or every live key is tried); the signature; `iss` = `sub` = `client_id`; `aud` = the token endpoint; `exp` present, not passed (30 s skew), lifetime ≤ 5 minutes; `nbf`; `jti` present, then claimed once | 401 | `invalid_client` | "The client assertion is not valid: <why>." / "The client assertion's jti was already used." | `assertion-invalid`, `assertion-replay` |
| 5c | `tls_client_auth`: `clientCertificate(req)` has a thumbprint, registered and live for this client [R] | 401 | `invalid_client` | "The client certificate is missing or not registered." | `certificate-missing`, `certificate-unknown` |
| 6 | DPoP, when the client binds by DPoP: one `DPoP` header; the proof (§9.2) with `htm` POST and `htu` = the token endpoint; no `ath`; `jti` claimed | 400 | `invalid_dpop_proof` | "The DPoP proof is not valid: <why>." | `dpop-invalid`, `dpop-replay` |

Success hands `issue` the client, `confirmation` (`{ "x5t#S256": thumbprint }`
for certificate binding, `{ jkt }` for DPoP, `undefined` for none) and
`tokenType` (`"DPoP"` or `"Bearer"`, RFC 9449 §5).

When the client sent its secret in `Authorization: Basic`, a 401 carries
`WWW-Authenticate: Basic` (RFC 6749 §5.2).

### 7.2 On each API call (`requests()`)

Refusals are problem+json, `{ type: "about:blank", title, status, code, detail }`,
as @bunnery/security answers today (`lib/serve/respond.ts:51`), with
`Cache-Control: no-store`.

| # | Check | Status | `code` | `WWW-Authenticate` |
|---|---|---|---|---|
| 0 | The app's `token(req)`: absent, or not valid | 401 | `token-missing`, `token-invalid` | `Bearer` or `DPoP` (by the client's binding), `algs` for DPoP |
| 0b | Client exists and is active (a revoked client stops at once, even with a live token) | 401 | `client-unknown`, `client-inactive` | `Bearer error="invalid_token"` |
| 0c | The floor | 401 | `client-below-floor` | — |
| 1 | IP allowlist [R] | 403 | `address-not-allowed` | — |
| 2 | Certificate binding: the token's `cnf.x5t#S256` equals `clientCertificate(req).thumbprint` (the parent's `certificateBound`) [R, RFC 8705 §3] | 401 | `certificate-missing`, `certificate-binding-mismatch` | `Bearer error="invalid_token"` |
| 3 | DPoP binding, when the client binds by DPoP **or** the token has `cnf.jkt`: scheme `DPoP` (Bearer refused, RFC 9449 §7.2); one `DPoP` header; the proof (§9.2) for this method and `publicOrigin` + path; `ath` of this token; its key's thumbprint = `cnf.jkt`; a token issued before `tokenBinding.since` refused [R]; `jti` claimed | 401 | `dpop-required`, `dpop-proof-invalid`, `dpop-key-mismatch`, `dpop-token-predates-requirement`, `dpop-replay` | `DPoP error="invalid_dpop_proof"` (or `invalid_token` for the key and the date), `algs="EdDSA ES256"` |
| 4 | Request signature, when the client signs (§8): find it; parse; the required components; the algorithm; the window; the key id live for this client; the signature; the body's digest; then the nonce claimed | 401 | `signature-missing`, `signature-malformed`, `signature-components`, `signature-algorithm`, `signature-window`, `signature-unknown-key`, `signature-invalid`, `signature-digest`, `signature-replay` | — |

- The `detail` uses the integration's wording, for example "The request
  signature is not valid (window)." [R], so partners can act on it. RFC 9421
  §8.3 warns about oracles; `uniformErrors: true` replaces the details with
  one sentence per status (Q15).
- `address-not-allowed` is 403 because the caller authenticated and is
  refused for where it is, as the integration answers [R].
- A server-side failure is never a 401: the replay store down is 503
  `replay-store-unavailable` with `Retry-After` (§10); an unreadable sealed
  secret is logged as an error and the partner sees `signature-unknown-key`
  (§12.4).
- Success: `partnerOf(req)` is set, and the request continues.

---

## 8. Request signing (RFC 9421) in detail

### 8.1 Finding the signature

- `Signature-Input` and `Signature` are parsed as dictionaries with a strict
  Structured Fields reader (RFC 8941, the subset §3.1 needs: inner lists,
  strings, integers, byte sequences, parameters). A field that does not parse:
  `signature-malformed`.
- **Selection by `tag`** (Q10): with `requestSigning.tag` set, the one member
  whose `tag` parameter equals it; without, the single member present; several
  without a tag: `signature-malformed` ("several signatures and no tag to
  choose"). The label is never read for meaning (RFC 9421 §7.2.5). A partner
  that sends only the label `request` and no tag works when it sends one
  signature.
- At most 4 members and 8 KiB per field; past that, `signature-malformed`.

### 8.2 Components and parameters

- **Required components** (default) [R]: `@method`, `@target-uri`, and
  `content-digest` when the request has a body. Proposed additions
  (Q13): `content-type` with a body (RFC 9530 §6.3), and the policy's
  `components`. A missing one: `signature-components`.
- **Parameters:** `created`, `expires`, `nonce`, `keyid` required; `alg`
  optional, and when present it must equal the policy's (Q11). A wrong `alg`:
  `signature-algorithm`.
- **Window** [R]: `expires - created` ≤ 300 s; `created` ≤ now + 30 s;
  `expires` ≥ now - 30 s. Outside: `signature-window`.
- **Key:** `keyid` names a live credential of this client (`notBefore` ≤ now <
  `notAfter`), of the policy's algorithm. Otherwise: `signature-unknown-key`.
- **Nonce:** at most 128 characters; claimed after the signature and the
  digest verified, for `expires + 30 s - now` and at least 10 minutes [R].
  Seen: `signature-replay`.

### 8.3 `@target-uri` is the public URL

`publicOrigin` (one origin, or a function of the request for several host
names) is parsed once at setup. `@target-uri` is `publicOrigin` plus the
request target as received (`originalUrl`, before any mount strips a prefix).
`@authority` and `@scheme` come from it too. Never from `Host` or
`X-Forwarded-*` alone: probe 26 shows `req.url` is `http:` and the internal
host behind a proxy [M], and a header-derived origin lets a caller choose what
the server signs against.

**The partner's debugging aid** [R]: partners print their signature base.
`signatureBase()` is exported from the browser-safe root so they can. In
development, `debugSignatureBase: true` adds the server's own base to a
`signature-invalid` refusal, which shows a public-URL mismatch at once; it is
refused in production (Q24).

### 8.4 The body and `Content-Digest`

- The digest is checked over the bytes as received: `req.buffer` in
  @bunnery/common (`BunRequest.ts:3755`; the adapter reads the body before the
  first handler unless `deferBody`), or `rawBody` under Nest's `rawBody: true`.
  If the middleware only sees a parsed copy, it refuses at setup, not per
  request (`webRequestSource` says `"parsed"`).
- `sha-256` and `sha-512` only (RFC 9530 §5); at least one must be present and
  match; others ignored. Mismatch or none accepted: `signature-digest`.
- The body is capped at the adapter's payload limit (RFC 9530 §6.7).
- The signature is verified **before** the body is hashed, so a forged request
  costs a header parse and one signature check, not a body hash.

### 8.5 Verification itself

- HMAC: `createHmac("sha256", secret).update(base).digest()`, length checked,
  then `timingSafeEqual` (probe 21: it throws on unequal lengths [M]).
- Ed25519: `verify(null, base, keyObject, signature)`, length 64 checked
  first.
- Several live keys under one key id cannot happen (rule 3); a rotated client
  has two key ids, and the partner names one.

---

## 9. Token binding

### 9.1 The certificate

The token's `cnf.x5t#S256` must equal the connection's certificate thumbprint,
read through the parent's `clientCertificate(req)` and compared with
`certificateBound(cnf, certificate)`. A listener-verified certificate without
a thumbprint (`source: "listener"`) cannot match, as the parent plan
specifies. After a certificate rotation, bound tokens fail on their next use
and the partner fetches a new one (RFC 8705 §6.3) [R].

### 9.2 DPoP

The proof check, in `@bunnery/signatures/server`'s `verifyDpopProof`:

1. one `DPoP` header, one compact JWS of three base64url parts, at most 8 KiB;
2. header `typ` `dpop+jwt`; `alg` `EdDSA` or `ES256` (Q26); `jwk` an OKP
   Ed25519 or EC P-256 public key, **with no `d`** (probe 20);
3. the signature with that key (ES256 as raw `r||s`, `dsaEncoding:
   "ieee-p1363"`, probe 22);
4. `jti` present and at most 128 characters; `htm` equal to the method; `htu`
   equal to `publicOrigin` + path after `new URL()` normalisation, query and
   fragment dropped (probe 22);
5. `iat` within 300 s in the past and 30 s in the future (Q12);
6. with a token: `ath` equals base64url SHA-256 of the token's ASCII;
   `jwkThumbprint(jwk)` equals `cnf.jkt`;
7. then `jti` claimed, keyed by the client and a hash of the `jti` (RFC 9449
   §11.1: "store only a hash thereof").

DPoP keys are never registered [R]: the key is bound per token at the token
endpoint.

---

## 10. The nonce and `jti` store

```ts
/** The same contract as @bunnery/encryption/http's ReplayStore. */
export interface ReplayStore {
  /** Keeps `id` for `ttlMs`; true when it was new, false when seen. One atomic step across processes. */
  readonly claim: (id: string, ttlMs: number) => boolean | Promise<boolean>;
}
```

- **Implementations**, in `@bunnery/signatures/server`: `memoryReplayStore()`
  for one process (bounded; when full it refuses with
  `replay-store-unavailable` rather than drop live entries, which would allow a
  replay), and `replayStore(cache)` over @bunnery/cache's atomic `increment`
  with a TTL, which @bunnery/encryption already ships in this shape
  (`packages/encryption/lib/http/replay.ts:58`). Whether the two packages share
  one implementation is Q18.
- **Keys:** `<kind>:<clientId>:<base64url SHA-256 of the value>`, where kind is
  `sig`, `jwt` or `dpop`. Fixed length, whatever the partner sends.
- **TTLs:** a signature nonce until `expires` + skew (at least 10 minutes [R]);
  an assertion `jti` until `exp` + skew; a DPoP `jti` for the proof window +
  skew.
- **Fail closed:** a store that throws or times out answers 503
  `replay-store-unavailable`, logged at most every 10 s. Never a pass.
- **better-auth:** @bunnery/auth adapts it to better-auth's `DpopReplayStore`
  (`reserve({ key, expiresAt, now })`), so one store serves both (§13.4).

---

## 11. Trusted proxies

- `proxies` is the partner middleware's own list, compiled once with
  `compileTrustProxy`. **Without it, the client address is the socket peer and
  no forwarded header is read**, even when the adapter's `trustProxy` trusts
  something: trusting a proxy for analytics is not trusting it for a partner's
  allowlist (the parent's reasoning for its certificate header, Q3 there).
- With it, the address is `resolveClientAddress` over that function, with
  `::ffff:`-mapped addresses normalised [R].
- **One list for both headers** [R]: `partnerVerification({ proxies,
  certificate })` installs the parent's `forwardedClientCertificate({ proxies,
  from })` with the same list, so the two cannot drift. An app that installs
  `forwardedClientCertificate` itself is warned at setup when its list
  differs (it can be compared: both are compiled from data).
- At most 20 entries by default, the integration's limit [R] (Q17).
- The deployment checklist in the docs: the gateway overwrites (never appends
  to) `X-Forwarded-For` and the certificate header; "verify optional" at the
  proxy (nginx `ssl_verify_client optional`, HAProxy `verify optional`); in
  Docker the gateway is the bridge network's gateway address [R, parent §3.4].

---

## 12. Rotation, storage, recording and alerts

### 12.1 Server-made secrets

- **Issue:** 32 random bytes (`crypto.getRandomValues`), shown once as
  base64url, with a new public key id. The client secret is stored as its
  SHA-256; the HMAC signing secret is stored sealed.
- **Rotate:** a new secret beside the old; the old gets `notAfter` = now + 1, 7
  or 30 days [R].
- **Revoke:** removed at once.
- Each is audited with a reason (the control plane's audit chain).
- For `client_secret`, every live hash is compared (constant time each, every
  one compared, as `verifyToken` does), and the matching key id is recorded,
  so the UI can show when the old secret stopped being used and it is safe to
  revoke early.

### 12.2 Partner keys and certificates

Registered beside the old one, whose `notAfter` is then set [R]. A public key's
default key id is its RFC 7638 thumbprint (Q20). Thumbprints rotate the same
way. DPoP keys are never registered.

### 12.3 The store

- New document kinds in @bunnery/security's store: `partnerClient` (the policy
  of §6.1, plus who changed it and why) and `partnerSettings` (the gateway
  settings: the proxies, the certificate header and format, the public origin,
  the floor).
- `DEFAULT_SEALED_FIELDS` gains `partnerClient: ["requestSigning.secrets.*.secret"]`
  (the sealing codec's paths take indexes, `lib/sealing/fields.ts:146`).
- Writes go through the control plane: `/partners/*` routes in
  `createSecurityApi` (PR-P8), with two-person approval for `partnerSettings`
  when the control plane runs `approvals: "two-person"` [R], and **turning
  the certificate source off is refused while a client uses
  `tls_client_auth` or certificate binding** [R].

### 12.4 Losing the sealing key

A `SealedFieldError` with `reason: "unknown-key"` or `"auth"` on a partner
document is logged once per (client, key id) as an error naming both, never a
value [R]; the key is treated as absent (the partner sees
`signature-unknown-key`); and the enforcement point reports an agent warning,
`partners.sealedUnreadable`, which the `agentWarning` alert condition can
watch.

### 12.5 Recording and alerts

- **Every refusal** [R]: an event `partner.refused` with the client, the
  partner, the code, the reason, the address and the route, through
  @bunnery/security's analytics when `security` is given (redaction applies),
  or a `record(event)` hook otherwise. A counter `partners.refused` with
  dimensions `client` and `code`; a counter `partners.requests` with `client`
  for successes (the UI's "last seen").
- **A new address, not the first** [R]: per client, the addresses seen (by the
  policy's IPv6 prefix), remembered 90 days in shared state, the way
  `ApiKeyWatch` remembers a key's ASNs: the first is learned; a later new one is
  an event `partner.newAddress`.
- **Alert presets** (`lib/control/alerts/presets.ts`):
  - `partnerFailures`: `threshold` on `partners.refused`, `groupBy: "client"`,
    10 minutes, 5 [R]; one open alert per client (`AlertRecord.key`), which
    gives the 10-minute de-duplication;
  - `partnerNewAddress`: one alert per event.
- **"Listed until acknowledged"** [R] needs an acknowledged state on alerts,
  which the control plane does not have [V, §2.1]: an `acknowledgedAt` and
  `acknowledgedBy`, and a route, as part of PR-P7 (Q21).

---

## 13. Which package, and why

### 13.1 The placement

| Part | Proposed home | Why | Alternatives |
|---|---|---|---|
| RFC 9421 base, `Signature-Input`/`Signature` fields, RFC 9530 digests, RFC 7638 thumbprints, compact JWS (EdDSA, ES256), DPoP proof and client assertion **making** | **New package `@bunnery/signatures`, root** (browser-safe, WebCrypto, no dependency) | A browser makes DPoP proofs; a partner's or our own outbound client signs requests; neither should pull a server package. @bunnery/encryption set this shape. | @bunnery/common `./signatures` and `./dpop`, with the client-side signer copied into @bunnery/client and the two tested against each other; or all of it in @bunnery/security `./partners` (Q1, Q2) |
| **Verifying** them, the replay stores | `@bunnery/signatures/server` (`node:crypto`, synchronous) | The hot path: 0.6 µs HMAC against 10 µs through WebCrypto (probe 21) | the same alternatives |
| Signing outbound requests, DPoP proofs and `Content-Digest` as @bunnery/client middleware | `@bunnery/signatures/client` (@bunnery/client an optional peer) | The `encryptRoutes` precedent | in @bunnery/client itself (Q2) |
| The four-setting policy, the registry, the ordered checks, the token endpoint helper, recording, alerts | **@bunnery/security, new `./partners` subpath** | It owns the store, sealing, the CIDR trie, analytics, alerts, the control plane, audit and two-person approval, and its UI | a new `@bunnery/partners` package (one more package, the same dependencies); or @bunnery/auth (Q3) |
| Client certificates, `certificateBound`, thumbprints | @bunnery/common `./mtls` (the parent plan) | Decided there | — |
| Nest | @bunnery/nest `./security` | It already has @bunnery/security as its peer, and a guard and decorators | a new `./partners` entry (Q22) |
| better-auth | @bunnery/auth, later | Its core already has DPoP verification and the assertion signer (probe 25) | — |
| Admin screens | @bunnery/ui `/security`, later | It is the security control plane's UI | — |

**Dependencies.** `@bunnery/signatures` has none. @bunnery/security takes it
as a runtime dependency (zero-dependency, small, and only `./partners` imports
it, so tree shaking keeps it out of other entries) (Q4). `./partners` also
imports `@bunnery/common/mtls`.

**Why not one place for all of it.** The verifying half and the making half
must build the same signature base. With the base in one browser-safe module
that both import, they cannot drift; a copy in two packages can, however good
its cross-tests.

### 13.2 Fitting into @bunnery/security's engine

- `partnerOf(req)` feeds the engine's subject keys, so limits and counted rules
  can count per partner: a new `SubjectKeyPart` `partner`, set after `requests()`
  verified the call (Q3).
- A verified partner is never exempt from the engine's lists and bans the way
  a service identity can be (`ServiceIdentity.exempt`): partners are outside
  callers.

### 13.3 Nest

```ts
@Module({ imports: [SecurityModule.forRoot({ policy, partners: partnerOptions })] })
export class AppModule {}

@Controller("partner")
@UseGuards(PartnerGuard)
export class OrdersController {
  @Get("orders") list(@Partner() partner: VerifiedPartner) {}
}
```

- `PartnerGuard` runs §7.2 on `getRequest<BunRequest>()`, the real type.
  `@Partner()` reads `partnerOf(req)`. `@PartnerRoute({ components })` adds a
  route's own required components.
- Digests need `rawBody: true` on the Nest app; the module refuses to start
  without it when any client signs (§8.4).
- A refusal is either a `PartnerRefusalException` (like
  `SecurityRefusalException`, which an exception filter can reshape) or the
  @bunnery/encryption guard's style (the guard writes the answer and its
  promise never settles, so no filter can change the `code` the client acts
  on). Q22 proposes the second, for the same reason as there.
- The token endpoint in Nest is a controller method calling
  `partners.authenticateClient(req)`.
- Files follow the Nest conventions: `partner.guard.ts`,
  `partner.decorator.ts`, `partner.interface.ts`, one role each.

### 13.4 @bunnery/auth and better-auth

- better-auth 1.7.27's core has `verifyDpopProof`, `enforceDpopBinding`, a
  pluggable `DpopReplayStore`, and the `private_key_jwt` signer (§2.1). Probe 25
  shows our formats interoperate both ways [M].
- @bunnery/auth gets, later, an adapter from our `ReplayStore` to
  `DpopReplayStore`, so a better-auth resource server and our middleware share
  one store.
- Whether better-auth's OAuth provider plugin can authenticate clients by
  `private_key_jwt` or `tls_client_auth` and issue bound tokens is [U]: the
  plugin is a separate package not in the lock. If it can, an
  `authenticateClient` hook there replaces our `tokenEndpoint` wrapper for
  apps on better-auth (Q5).

### 13.5 The admin UI, later

A Partners section in `/security`, over the `/partners/*` routes:

- the list of partners and clients (paginated; empty and loading states),
  each client's four settings, and its live credentials with their key ids,
  `notBefore`/`notAfter` and last use;
- Issue, Rotate (with the overlap: 1, 7 or 30 days) and Revoke, with a reason,
  the new secret shown once with a copy button;
- registering a public key (a JWK or PEM) or a certificate (a PEM, whose
  thumbprint is shown before saving, validated with `X509Certificate` [R]);
- the gateway settings, with two-person approval in production;
- refusals per client and per address, the alerts, and acknowledging them;
- a signature-base tool: paste a request, see the base the server builds
  (from `signatureBase()`), the integration's most asked question [R].

It follows @bunnery/ui's rules (placeholders, validation matching the API's
schemas, skeletons, empty and error states, the kit's frame, the mount and the
embed). It is one or two PRs of its own after PR-P8.

---

## 14. PR breakdown

Sizes: **S** under 300 lines, **M** 300 to 900, **L** over 900, tests
included. Each PR carries its README, site and skill changes (CLAUDE.md, "The
four stay in step").

| PR | What | Size | Needs |
|---|---|---|---|
| **PR-P1** | `@bunnery/signatures` scaffold with the packaging recipe (the copied `tsconfig.build.json` and `scripts/build-declarations.ts`, `consumer-check.json`, `packaging`, `messages`, `treeShaking` and `entryIsolation`-style tests, `sideEffects: false`, `LICENSE`, README); the Structured Fields subset; `signatureBase`, `parseSignatureInput`, `serializeSignatureInput`; `contentDigest`; `jwkThumbprint`; the RFC vectors as tests | L, ~1,100 | — |
| **PR-P2** | Signing and verifying: `signRequest` (root, WebCrypto: `hmac-sha256`, `ed25519`) and `verifyRequestSignature` (`./server`, synchronous `node:crypto`); compact JWS for EdDSA and ES256; `createDpopProof` / `verifyDpopProof`; `createClientAssertion` / `verifyClientAssertion`; `memoryReplayStore`, `replayStore(cache)` | M, ~850 | P1 |
| **PR-P3** | `./client`: `signRequests`, `dpop`, `withContentDigest` as @bunnery/client middleware; the browser-entry checks (no `node:*` reachable, a bundle-size bound with a negative control) | S, ~300 | P2 |
| **PR-P4** | @bunnery/security `./partners`: the policy type and its schema, the coherence rules and the floor, compiling, `partnerVerification().requests()` with §7.2, problem codes and `WWW-Authenticate`, `publicOrigin`, the digest, `partnerOf` | L, ~1,300 | P2; the parent's PR-T1 and PR-T2 for the certificate rows (stubbed until then) |
| **PR-P5** | The token endpoint: `authenticateClient`, `tokenEndpoint(issue)`, the three methods, DPoP at issuance, RFC 6749 error bodies, `issueClientSecret` | M, ~750 | P4 |
| **PR-P6** | The store-backed registry: `partnerClient` and `partnerSettings` documents, sealed HMAC secrets, following the change feed, rotation with overlaps, the unreadable-secret handling | M, ~800 | P4, @bunnery/security's store |
| **PR-P7** | Recording and alerts: events, counters, the new-address memory, the two presets, the acknowledged state on alerts | M, ~650 | P4, P6 |
| **PR-P8** | Control plane: `/partners/*` routes, contract types and schemas, two-person approval for settings, the "certificate source in use" refusal, OpenAPI, the UI's regenerated route map | M, ~700 | P6 |
| **PR-P9** | Nest: `PartnerGuard`, `@Partner()`, `@PartnerRoute()`, the `rawBody` check; the Nest matrix columns | M, ~450 | P4, P5 |
| **PR-P10** | Examples and the playground: `examples/security/partners/` (each method, each binding, signing, rotation), a playground partner calling the demo | M, ~700 | P5, P7 |
| later | The `/security` Partners screens (§13.5) | L, ~1,800 | P8 |
| later | @bunnery/auth's replay-store adapter | S, ~150 | P2 |

P1 to P3 need nothing from the mTLS build and can start at once. P4 can start
with the certificate rows behind a stub of `clientCertificate(req)` and switch
to the real one when PR-T2 lands.

---

## 15. JIT and AOT

- **At setup, once:**
  - each client policy compiled per revision into one fixed-shape object
    (§6.4): `KeyObject`s, `Buffer` secrets, a thumbprint `Set`, a `CidrTrie`,
    numbers for the windows;
  - `publicOrigin` parsed; the proxy matcher compiled; header names
    lower-cased; the required-component list built as an array of strings;
  - the Structured Fields reader's token pattern built at module level, never
    per request.
- **Per request:**
  - one header read per field; the dictionary parsed by scanning characters,
    no regular expression built;
  - `node:crypto`, synchronous: HMAC 0.6 µs, Ed25519 about 60 µs, ES256 about
    62 µs (probes 20 to 22); no WebCrypto await on the server path (an awaited
    HMAC costs 10 µs, probe 21);
  - `Uint8Array.fromBase64` and `toBase64({ alphabet: "base64url" })`, native,
    for every base64 (present on 1.5.0, parent probe 10; on the users' floor,
    1.4.2, [U], so a fallback through `Buffer` stays until confirmed);
  - digests with `createHash` (or `Bun.SHA256.hash`, 0.84 against 1.15 µs at 1
    KiB, the same at 64 KiB: probe 21), only after the signature verified;
  - no BigInt, no `delete`, no per-request clone or merge; result objects of
    one shape, every member present;
  - the replay claim is the only await, and only when the store is async; the
    memory store answers synchronously.
- **Check:** `bun check --aot --explain` on a driver that sets up
  `partnerVerification` with a signing client and serves one signed request at
  the top level. `@bunnery/security/partners` and `@bunnery/signatures/server`
  go in `REQUEST_ENTRIES` of `scripts/aot-explain.ts`, and
  `@bunnery/signatures/client` too (it runs on every outbound request). A
  JIT-against-compiled measurement needs the maintainer's yes.

---

## 16. Tests (with negative controls)

- **The RFCs' own vectors** (P1, P2): B.2.5 and B.2.6 reproduced byte for byte
  (probe 23 as a test), with the prehash, the reordered-parameters, the
  label-in-base, the changed-path, the absent-field and the duplicate-component
  controls; RFC 9530 B.1 and the RFC 9421 test-request digest; RFC 7638 §3.1
  and RFC 9449 §6.1 thumbprints with the naive-stringify control; the RFC 9449
  Figure 5 and 13 proofs verify on `node:crypto` **and the default DER
  encoding fails them** (the control that pins `ieee-p1363`).
- **Interop** (P2): an assertion from better-auth's signer verifies; our DPoP
  proof passes better-auth's verifier (probe 25 as a test, in @bunnery/auth's
  suite so @bunnery/signatures stays dependency-free).
- **Parsing:** a fuzz of `Signature-Input` against a reference serialiser:
  unclosed quotes (RFC 9421 erratum 8103's attack), injected newlines, huge
  integers, non-ASCII; each refused as `signature-malformed`, never a 500.
- **Each row of §7.1 and §7.2:** the passing request, then one change that
  fails exactly that row with exactly that code. The control for the order: a
  request that fails two rows reports the earlier one.
- **Replay claims last:** an unsigned request with a fresh nonce leaves the
  store unchanged (a spy store); the control is the same request signed, which
  claims it.
- **Window and skew:** at the edges (±30 s, 300 s apart), with a fake clock.
- **One method only:** a valid secret plus a valid assertion → refused.
- **The floor:** a bearer-only client refused in production and accepted with
  `floor: "off"`; a callback returning one anyway → `client-below-floor`.
- **Coherence:** each rule of §6.2 refused, each with the smallest policy that
  breaks it.
- **Proxies:** `X-Forwarded-For` from an untrusted peer ignored for the
  allowlist; the control is the same header from a listed proxy, which counts;
  the adapter's `trustProxy` set while `proxies` is not → still the socket
  peer.
- **`@target-uri`:** a partner signing the internal URL fails, the public one
  passes (`publicOrigin`); `X-Forwarded-Host` from anyone does not change the
  base.
- **Bodies:** a digest over other bytes → `signature-digest`; a deprecated
  `md5` digest alone → refused; the parsed-copy-only setup → refused at start.
- **DPoP:** a bound token sent as `Bearer` → `dpop-required`; a proof with `d`
  in its `jwk` → refused (the probe 20 finding); `htu` with a query passes, with
  another path fails; a token issued before `tokenBinding.since` → refused.
- **Certificate binding:** the parent's test CA (PR-T4) makes two client
  certificates; a token bound to one, presented with the other → 401
  `certificate-binding-mismatch`.
- **Rotation:** two live secrets both pass during the overlap, the old one fails
  after `notAfter`, with a fake clock.
- **Store-backed registry:** a revoke applies on the next call in a second
  process sharing the store (the multi-process harness).
- **Sealing:** a ring without the sealing key → the error log names the
  client and the key id, and contains no secret (a marker value searched in the
  log and the answer, as @bunnery/encryption's `leaks.test.ts` does).
- **Recording:** each refusal produces one event and one counter increment;
  five in ten minutes open one alert; a sixth does not open a second.
- **Replay store down:** 503 `replay-store-unavailable`, never a pass; the
  memory store full → 503.
- **Browser safety** (P3): `@bunnery/signatures` and `./client` bundle with no
  `node:*`; one export stays under a measured size, with the `sideEffects`
  negative control.
- **Messages:** every new message checked by `messages.test.ts` (no plan
  citations).
- **Nest** (P9): the guard on Nest 11 and 12 (the matrix columns), the
  `rawBody` refusal, and an exception filter that cannot change the code.

---

## 17. Docs to update

- **@bunnery/signatures README** (new): signing and verifying, DPoP, client
  assertions, the replay stores, the debugging of a signature base, "sign the
  public URL", "do not re-order the query".
- **@bunnery/security README:** a `## Partners` section: the four settings,
  the order of checks and every code, the floor, rotation, the store and the
  control-plane routes, the deployment checklist (§11).
- **@bunnery/client README:** the three middleware.
- **@bunnery/nest README:** the guard and decorators, `rawBody: true`.
- **@bunnery/auth README:** the replay-store adapter, when it lands.
- **Site:** a guide per audience: `content/security/partners.mdx` (setting it
  up) and a partner-facing page, "Calling an API that verifies partners"
  (signing, DPoP, printing the base), each step's files in
  `examples/docs/…`.
- **Skill:** `bun scripts/build-skill.ts`; Pitfalls in the hand-written part:
  `req.url` is the internal URL; `timingSafeEqual` throws on length;
  ES256 needs `ieee-p1363`; `createPublicKey` accepts a private JWK; labels
  carry no meaning.
- **CLAUDE.md:** the package map gains `@bunnery/signatures`; the packaging
  recipe's copied files grow by one copy each.
- **This plans folder's index** (done with this file).

---

## 18. Risks

- **The public URL.** Most failures in practice [R]. Mitigation: `publicOrigin`
  required whenever a covered component needs it, the debug base in
  development, the partner-facing page.
- **A new package.** One more for the release, the packaging guards, the
  rename check and the copies of the build files. Mitigation: it is
  dependency-free and shaped like @bunnery/encryption; Q1 offers the
  no-new-package alternative.
- **HMAC means we can forge.** RFC 9421 §7.3.3. Mitigation: sealed at rest,
  never logged, Ed25519 recommended in the docs and the UI.
- **The replay store as a single point.** Fail closed means an outage refuses
  partners. Mitigation: 503 with `Retry-After`, an agent warning, and
  @bunnery/cache's shared drivers; the memory store for one process.
- **The callback is the app's.** An app's own `clients()` could hand over an
  incoherent policy. Mitigation: the rules run again on every compile, so it
  cannot.
- **Detailed refusals are an oracle** (RFC 9421 §8.3). Mitigation:
  `uniformErrors`.
- **Bodies are buffered.** Signing with a digest means the whole body is read
  before the handler. Mitigation: the adapter's payload cap; large uploads
  should sign a digest computed on the fly by a later trailer-based design, not
  in v1.
- **Better-auth moves.** Its OAuth helpers are recent. Mitigation: probe 25
  becomes a test that runs in the better-auth matrix columns.
- **The parent's pieces are in flight.** PR-P4's certificate rows depend on
  `./mtls`. Mitigation: a stub, and the rows' tests switch to the real source
  when PR-T2 lands.

---

## 19. Sources

- RFC 9421, HTTP Message Signatures: https://www.rfc-editor.org/rfc/rfc9421
  (errata, among them 8103 and 9395: https://www.rfc-editor.org/errata/rfc9421)
- RFC 9530, Digest Fields: https://www.rfc-editor.org/rfc/rfc9530 (erratum
  8890: https://www.rfc-editor.org/errata/rfc9530)
- RFC 9449, DPoP: https://www.rfc-editor.org/rfc/rfc9449
- RFC 7523, JWT profile for client authentication:
  https://www.rfc-editor.org/rfc/rfc7523
- RFC 7521, the assertion framework: https://www.rfc-editor.org/rfc/rfc7521
- RFC 8705, OAuth mutual TLS: https://www.rfc-editor.org/rfc/rfc8705
- RFC 7638, JWK thumbprints: https://www.rfc-editor.org/rfc/rfc7638
- RFC 6749, OAuth 2.0: https://www.rfc-editor.org/rfc/rfc6749
- RFC 8941, Structured Fields: https://www.rfc-editor.org/rfc/rfc8941
- better-auth 1.7.27's core: `node_modules/@better-auth/core/dist/oauth2/`
- The parent plan: [`README.md`](README.md); @bunnery/encryption:
  `packages/encryption/`; @bunnery/security: `packages/security/lib/`
- A production integration's design notes (anonymised, relayed by the
  coordinator, 2026-12-24).

---

## 20. Open questions for the maintainer

Each has a proposal; accepting them all is one answer.

1. **Where the standards live.** Proposed: a new zero-dependency package
   (root browser-safe on WebCrypto, `./server` on `node:crypto`, `./client` as
   @bunnery/client middleware), like @bunnery/encryption. Alternatives:
   @bunnery/common subpaths `./signatures` and `./dpop`, with the client-side
   signer copied into @bunnery/client; or everything in @bunnery/security
   `./partners`.
2. **Its name and entries.** Proposed: `@bunnery/signatures`, with `.`,
   `./server` and `./client`. Alternatives: `@bunnery/httpsig`,
   `@bunnery/proof`; the client middleware in @bunnery/client instead of
   `./client`.
3. **Where the middleware lives.** Proposed: @bunnery/security, a new
   `./partners` subpath, with a `partner` subject key for the engine's limits
   and counted rules. Alternatives: a new `@bunnery/partners` package;
   @bunnery/auth; no subject key.
4. **The dependency.** Proposed: @bunnery/security takes
   `@bunnery/signatures` as a runtime dependency. Alternative: an optional peer
   needed by `./partners` only.
5. **Token issuance.** Proposed: not in v1; `authenticateClient(req)` and
   `tokenEndpoint(issue)` authenticate the client and hand the app the
   confirmation and token type, and the app (or better-auth) mints the token.
   Alternatives: ship a minimal `client_credentials` issuer (Ed25519 JWTs);
   require better-auth's OAuth provider plugin, once its support is checked.
6. **Token verification on API calls.** Proposed: the app's `token(req)`
   callback returns `{ clientId, confirmation, issuedAt, scheme }`.
   Alternatives: a built-in JWT verifier over a JWKS; also identifying a
   signature-only client by its key id (no token), as
   `identify: "signature"`.
7. **The public names.**
   - Proposed in @bunnery/security `./partners`: `partnerVerification`, its
     `requests()`, `authenticateClient()`, `tokenEndpoint()`; `partnerOf`;
     `partnerRegistry`; the types `PartnerClient`, `PartnerSettings`,
     `VerifiedPartner`, `PartnerVerificationOptions`; `issueClientSecret`.
   - Proposed in `@bunnery/signatures`: `signatureBase`, `parseSignatureInput`,
     `serializeSignatureInput`, `signRequest`, `contentDigest`,
     `jwkThumbprint`, `createDpopProof`, `createClientAssertion`, the type
     `ReplayStore`; in `./server`: `verifyRequestSignature`,
     `verifyContentDigest`, `verifyDpopProof`, `verifyClientAssertion`,
     `memoryReplayStore`, `replayStore`; in `./client`: `signRequests`, `dpop`,
     `withContentDigest`.
   - Proposed in @bunnery/nest `./security`: `PartnerGuard`, `@Partner()`,
     `@PartnerRoute()`.
   - Alternatives: `verifyPartners` for the factory; `partners()`;
     `requirePartner()` for `requests()`.
8. **The policy's fields and values.** Proposed: `clientAuth.method`
   `"client_secret" | "private_key_jwt" | "tls_client_auth"` (`client_secret`
   accepting both HTTP Basic and the form, which RFC 7591 names
   `client_secret_basic` and `client_secret_post`); `requestSigning.alg`
   `"off" | "hmac-sha256" | "ed25519"`; `tokenBinding.mode`
   `"none" | "certificate" | "dpop"` with `since`; `ipAllowlist`; `Live`'s
   `keyId`, `notBefore`, `notAfter`. Alternatives: RFC 7591's two secret
   names as separate methods; `tokenBinding` as a plain string with
   `bindingSince` beside it.
9. **`tls_client_auth` matching.** Proposed: registered thumbprints only, as
   the integration runs it, under the name `tls_client_auth` (the chain is
   validated at the gateway), and any published metadata says so.
   Alternatives: also RFC 8705 §2.1 subject or SAN matching; call the
   thumbprint method `self_signed_tls_client_auth`.
10. **Choosing the signature.** Proposed: by the `tag` parameter when the
    policy names one, else the single signature present; the label never
    read. Alternative: the label `request`, as the integration does.
11. **Required components and parameters.** Proposed: `@method`,
    `@target-uri`, and `content-digest` with a body; `created`, `expires`,
    `nonce`, `keyid` required; `alg` optional but equal to the policy when
    present. Alternative: `alg` required, as the integration does.
12. **The windows.** Proposed: `created` to `expires` at most 300 s; 30 s
    skew; nonces kept until `expires` + skew, at least 10 minutes; an
    assertion's lifetime at most 300 s; a DPoP proof's `iat` within 300 s past
    and 30 s ahead. Alternatives: other figures; per-client overrides.
13. **Digests and extra components.** Proposed: `sha-256` and `sha-512`
    only; required whenever there is a body; the body capped at the adapter's
    payload limit; `content-type` also required with a body (RFC 9530 §6.3).
    Alternatives: `content-type` not required; a separate digest size cap.
14. **The assertion's audience.** Proposed: the token endpoint URL, plus an
    optional `issuer` identifier also accepted. Alternative: the token
    endpoint URL only.
15. **The API-call codes and statuses.** Proposed: 403 `address-not-allowed`;
    401 for `token-missing`, `token-invalid`, `client-unknown`,
    `client-inactive`, `client-below-floor`, `certificate-missing`,
    `certificate-binding-mismatch`, `dpop-required`, `dpop-proof-invalid`,
    `dpop-key-mismatch`, `dpop-token-predates-requirement`, `dpop-replay`,
    `signature-missing`, `signature-malformed`, `signature-components`,
    `signature-algorithm`, `signature-window`, `signature-unknown-key`,
    `signature-invalid`, `signature-digest`, `signature-replay`; 503
    `replay-store-unavailable`; specific `detail` texts by default, with
    `uniformErrors: true` for one sentence per status. Alternatives: one code
    `signature-invalid` with a `problem` member, as the integration does;
    400 for `signature-malformed`; uniform texts by default.
16. **The token endpoint's answers.** Proposed: RFC 6749 JSON; 401
    `invalid_client` for every client-authentication failure, the address
    included (with `WWW-Authenticate: Basic` after a Basic attempt); 400
    `invalid_dpop_proof`; the recorded reasons of §7.1. Alternatives: 403 for
    the address; 401 for DPoP failures, as the integration does.
17. **Trusted proxies.** Proposed: the middleware's own `proxies` list,
    required before any forwarded header is read (otherwise the socket peer,
    whatever the adapter trusts), installed into `forwardedClientCertificate`
    too so there is one list, at most 20 entries. Alternatives: default to
    the adapter's `trustProxy`; no cap.
18. **The replay store.** Proposed: the `claim(id, ttlMs)` contract
    @bunnery/encryption already has, implemented in `@bunnery/signatures/server`,
    with @bunnery/encryption re-exporting it from there later; fail closed with
    503; a full memory store refuses rather than evicts. Alternatives: keep
    two copies; evict the soonest-expiring entry.
19. **How fresh the registry is.** Proposed: the callback on every call with
    compiled policies cached by revision; the store-backed registry follows the
    change feed, at most 30 s stale on a polling store. Alternative: a fixed
    30 s cache, as the integration has.
20. **Secrets and key ids.** Proposed: 32 random bytes shown once; the client
    secret stored as SHA-256, the HMAC secret sealed (`DEFAULT_SEALED_FIELDS`
    gains the path); server-made key ids random and short (`k_` and 10 base32
    characters); a registered public key's default key id its RFC 7638
    thumbprint; overlaps of 1, 7 or 30 days, at most 30; at most 3 live
    credentials of a kind. Alternatives: a slow hash for the client secret;
    other key id formats; any overlap length.
21. **Store, control plane and alerts.** Proposed: document kinds
    `partnerClient` and `partnerSettings`; `/partners/*` routes; two-person
    approval for settings under `approvals: "two-person"`; turning the
    certificate source off refused while used; the alert presets
    `partnerFailures` (5 in 10 minutes per client) and `partnerNewAddress`;
    an acknowledged state for all alerts (`acknowledgedAt`, `acknowledgedBy`,
    a route). Alternatives: partner documents outside the security store; no
    acknowledged state (alerts close on their own).
22. **Nest.** Proposed: in `@bunnery/nest/security`; the guard writes the
    refusal and never settles, as @bunnery/encryption's guard does; `rawBody:
    true` required when any client signs. Alternatives: a new
    `@bunnery/nest/partners` entry; a `PartnerRefusalException` that filters
    can reshape.
23. **The floor.** Proposed: `floor: "production" | "always" | "off"`,
    default `"production"` (on when `NODE_ENV` is `production`); the IP
    allowlist never counts. Alternatives: default `"always"`; the allowlist
    counting when combined with a secret.
24. **The debugging aid.** Proposed: `signatureBase()` exported for partners,
    and `debugSignatureBase: true` adding the server's base to a
    `signature-invalid` refusal, refused in production. Alternative: the
    export only.
25. **Event and webhook signing.** Proposed: `signRequest` with its own keys
    and a `tag` such as `event`, the signer only; keeping signed events as
    evidence is a later item. Alternative: plan the evidence store now.
26. **DPoP algorithms.** Proposed: EdDSA and ES256, the integration's pair.
    Alternative: also ES512, PS256 and RS256, as better-auth accepts.
27. **DPoP server nonces** (`use_dpop_nonce`, `DPoP-Nonce`). Proposed: a
    follow-up, not in v1. Alternative: in v1, as an option.
28. **More signature algorithms** (RFC 9421's `ecdsa-p256-sha256`,
    `rsa-pss-sha512`). Proposed: not in v1. Alternative: `ecdsa-p256-sha256`
    now, since `node:crypto` covers it.
29. **A plain signature check for apps without @bunnery/security**
    (`requireRequestSignature({ keys })` in a `./http` entry on
    @bunnery/common, for webhook receivers). Proposed: later, on demand.
    Alternative: in PR-P3.
30. **A proxy signing for the client** (RFC 9421 Appendix B.3: the proxy
    signs the `Client-Cert` it injects, so the backend need not trust its
    address). Proposed: noted for later. Alternative: plan it with the mTLS
    work.
31. **Build order.** Proposed: PR-P1 to PR-P3 now, beside the mTLS build;
    PR-P4 with a stubbed certificate source until the parent's PR-T2; the UI
    after PR-P8. Alternative: wait for the mTLS PRs to land first.
32. **The @bunnery/auth adapter** from our `ReplayStore` to better-auth's
    `DpopReplayStore`. Proposed: later, S. Alternative: in PR-P2.
