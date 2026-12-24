# Probes (Bun 1.5.0+9749a871a, Linux x86_64, 2026-12-23)

Evidence for the [mTLS plan](../README.md). Each probe binds port 0, runs in
seconds and stops its own servers. Output is saved beside it as `*.out`. The
probes read throwaway certificates (1–2 days) from
`../_scratch/bunnery/mtls-probes/certs/`, beside the checkout (`MTLS_PROBE_CERTS`
names another folder), made with the openssl commands in the plan's
[§13](../README.md#13-reproducing-the-probes); never copy them into the
repository.

| Probe | Question | Answer |
|---|---|---|
| 01-serve-mtls.ts | Does Bun.serve verify client certificates, and can a handler see which? | Verifies at the handshake (requestCert+rejectUnauthorized+ca); handler sees nothing; rejectUnauthorized:false admits anyone |
| 02-node-https-mtls.ts | Does node:https in Bun expose the peer certificate? | Yes: subject, SANs, fingerprint256, raw, authorized/authorizationError |
| 03-reload-crl.ts | Does server.reload({ tls }) rotate the CA? Does `crl` work? | reload ignores tls silently; crl refuses the revoked cert |
| 04-crl-control.ts | Negative control for crl | Without crl both certs pass; with it only the revoked one is refused (Bun.serve and node:https) |
| 05-fetch-pool-and-x509.ts | Does fetch's pool mix client certs? X509Certificate for proxy mode? | Separate connections per cert; X509 parse ~35 µs |
| 06-fetch-ca-replace-or-add.ts | Does fetch `tls.ca` replace the roots? (needs network) | Replaces; `[...tls.rootCertificates, ca]` adds |
| 07-reload-crl.ts | Does reload({ tls: { crl } }) start revoking? | No |
| 09-node-https-front.ts | Can a node:https front carry the identity to router.fetch()? | By a header (spoof stripped), yes; by a WeakMap on the Request, no |
| 10-misc.ts | setSecureContext, Uint8Array base64/hex, randomUUIDv7 present? | All present |
| 11-setsecurecontext.ts | Does setSecureContext rotate the client CA on node:https? | Yes |

`43815-comment.md` is the comment posted to oven-sh/bun#43815.

## Partner verification probes (2026-12-24)

Evidence for the [partner verification sub-plan](../partner-verification.md),
on the same Bun. They need no certificates and no network (the RFCs' test
keys and vectors are embedded); 24 and 26 bind port 0 and stop their servers;
25 imports better-auth's core from the repository's `node_modules`. Timings
are rough per-call figures on a shared machine (load 5–10), not a framework
speed comparison.

| Probe | Question | Answer |
|---|---|---|
| 20-ed25519-jwk-thumbprint.ts | Ed25519 and JWK on node:crypto; RFC 7638 thumbprints right? | Sign/verify/export/import work; RFC 7638 §3.1 and RFC 9449 §6.1 values reproduced; `createPublicKey` accepts a private JWK (a verifier must refuse `d` itself) |
| 21-hmac-hashers.ts | HMAC, `timingSafeEqual` on unequal lengths, `Bun.CryptoHasher` HMAC mode, costs | `timingSafeEqual` throws `ERR_CRYPTO_TIMING_SAFE_EQUAL_LENGTH` on unequal lengths; CryptoHasher HMAC equals createHmac; ~0.6 µs per HMAC sync, ~10 µs awaited WebCrypto |
| 22-jws-dpop-verify.ts | ES256/EdDSA JWS verify on WebCrypto and node:crypto; the RFC 9449 example proofs | Both RFC 9449 proofs verify on both (node:crypto needs `dsaEncoding: "ieee-p1363"`); `ath` reproduced; ~60–75 µs per verify |
| 23-rfc9421-vectors.ts | Can a hand-built signature base reproduce RFC 9421 B.2.5 and B.2.6? | Yes, byte for byte (both algorithms are deterministic); six negative controls fail as they must, among them HMAC over a pre-hashed base (the reading reported erratum 9395 warns about) |
| 24-rfc9530-digest.ts | Content-Digest against the RFCs' values; does Bun's fetch touch it? | RFC 9421 and RFC 9530 B.1 values reproduced; RFC 9530 B.4's printed hex is not valid brotli (reported erratum 8890), its digest matches the real encoding; fetch sends the header as given |
| 25-better-auth-interop.ts | Do better-auth 1.7.27's private_key_jwt signer and DPoP verifier interoperate with hand-made ones? | Yes both ways; its replay store refuses a reused `jti`; `htm` and `ath` mismatches refused |
| 26-request-components.ts | What does Bun.serve give a verifier to rebuild `@target-uri`, `@authority` and fields from? | `req.url` is built from `Host` with `http:`; repeated fields joined with `", "` and trimmed; percent-encoding kept; dot segments removed |
