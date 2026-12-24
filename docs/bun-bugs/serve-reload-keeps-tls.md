# `server.reload({ tls })` keeps the old TLS settings, silently

| | |
|---|---|
| **Bun** | 1.4.2 (as reported upstream), 1.5.0 (`1.5.0+9749a871a`), Linux x64 |
| **Status** | Open: [oven-sh/bun#43815](https://github.com/oven-sh/bun/issues/43815); the 1.5.0 reproduction and the CRL case were added there as a comment |
| **Reproduction** | [`serve-reload-keeps-tls.ts`](./serve-reload-keeps-tls.ts) (exits 1 while present; it needs `openssl` on `PATH`) |
| **Worked around in** | `packages/common/lib/mtls/rotate.ts` (`rotateListener()`, a second listener with the new TLS) and `BunHttpAdapter`'s rebind; `serveMtls()`'s `reload()` uses `node:https`'s `setSecureContext()` instead |

## What happens

`Bun.serve`'s `server.reload()` takes the same options as `Bun.serve`,
`tls` included, and returns without an error, but only `fetch`, `error`,
`routes` and `websocket` change. A CRL passed to `reload()` does not
refuse the certificate it revokes, while the same CRL given at start does:

```
1.5.0 { before: "200", afterReloadWithCrl: "200", crlAtStart: "refused" }
```

The same holds for the certificate and the client CA (the mTLS plan's
probe 03).

## Why it is a bug

A call that accepts an option and ignores it gives no sign that a revoked
client is still let in, or that the certificate about to expire was not
replaced. It should apply the settings, or throw.

## How bunnery works around it

`rotateListener(adapter, tls)` binds a second listener on the same port
(`reusePort: true`) with the new settings, then stops the old one
gracefully; without `reusePort` it throws, and the README says to restart
the process. Covered by `packages/common/__tests__/mtls/front.test.ts`
(`rotateListener`, with the `reusePort` control).

**When it is fixed**, `rotateListener` can become a `reload()` call.
