# `node:https` does not report a verified client certificate

| | |
|---|---|
| **Bun** | 1.4.2, 1.4.3, 1.4.4, 1.4.5 (`a7733435c`), Linux x64; fixed in 1.4.6-canary.1 and 1.5.0 |
| **Status** | Fixed upstream: [oven-sh/bun#37251](https://github.com/oven-sh/bun/issues/37251) (closed 2026-08-13) and [#16834](https://github.com/oven-sh/bun/issues/16834) (closed 2026-12-04); the first stable release with the fix is 1.5.0 |
| **Reproduction** | [`node-https-peer-certificate-empty.ts`](./node-https-peer-certificate-empty.ts) (exits 1 while present; it needs `openssl` on `PATH`) |
| **Worked around in** | `packages/common/lib/mtls/front.ts`: `serveMtls()` throws a `ConfigError` at start on a Bun before 1.5.0 (`frontSupported`) |

## What happens

A `node:https` server with `requestCert: true` verifies a client
certificate (`req.socket.authorized` is `true`), but the request's socket
has no `getPeerCertificate()` method (it is not a `TLSSocket`), so the
server cannot learn which certificate it was:

```
1.4.5 { authorized: true, method: false, hasRaw: false }      exit 1
1.5.0 { authorized: true, method: true, subject: "client", hasRaw: true }   exit 0
```

Measured the same way on 1.4.2, 1.4.3 and 1.4.4 (no certificate contents),
and fixed on 1.4.6-canary.1.

## Why it is a bug

Node's `tls.TLSSocket#getPeerCertificate()` returns the peer's certificate,
its `raw` DER included, once the handshake verified it. Without it a server
knows that some trusted client connected, not which one.

## How bunnery works around it

`serveMtls()` exists to hand the verified certificate to the app, so on a
Bun without it the front would be useless: it refuses to start, naming the
release it needs, rather than serve requests with no identity. Covered by
`packages/common/__tests__/mtls/front.test.ts` (the refusal on an older
Bun, the version table). The rest of `@bunnery/common/mtls` works on 1.4.2.

**When the packages' `engines.bun` reaches 1.5.0**, `frontSupported` and the
refusal can go.
