# A per-`serverName` `requestCert` is skipped when the client sends no SNI

| | |
|---|---|
| **Bun** | 1.5.0 (`1.5.0+9749a871a`), Linux x64 |
| **Status** | Open: [oven-sh/bun#37196](https://github.com/oven-sh/bun/issues/37196) |
| **Reproduction** | [`per-sni-request-cert-skipped.ts`](./per-sni-request-cert-skipped.ts) (exits 1 while present; it needs `openssl` on `PATH`) |
| **Worked around in** | `packages/common/lib/mtls/tls.ts`: `mtls()` and `checkMtlsTls()` refuse an array of per-`serverName` entries with `requestCert` |

## What happens

With `tls` as an array of per-`serverName` entries, one of them requiring a
client certificate, a client that sends no SNI (it connects to an IP
address) is served by the first entry, the default. When the protected
entry is not first, the client completes the handshake with no certificate,
and its `Host` header still names the protected host:

```
1.5.0 { withSni: "refused", withoutSni: "200 reached, Host protected.test" }
```

## Why it is a bug

The per-name policy is bypassed by leaving out SNI, which the client
controls. A server that routes by `Host` then serves the protected host's
routes to a client that showed no certificate.

## How bunnery works around it

It never relies on a per-name client-certificate policy: `mtls()` puts
`requestCert` on the whole listener, and `mtls()` and `checkMtlsTls()`
throw a `ConfigError` for a per-`serverName` array with `requestCert`.
Covered by `packages/common/__tests__/mtls/listener.test.ts` (the refusals).

**When it is fixed**, per-name mTLS could be allowed.
