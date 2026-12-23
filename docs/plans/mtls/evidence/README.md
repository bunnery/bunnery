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
