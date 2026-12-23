Still reproduces on **1.5.0+9749a871a** (Linux x86_64).

A smaller check with `fetch` as the client: the server starts trusting only CA "B" for client certificates (`requestCert: true, rejectUnauthorized: true`), then `reload()` is called with `tls.ca` set to CA "A" and a new `fetch` handler. The new handler is live, the TLS change is not:

```
before reload, client cert from A: threw ECONNRESET
before reload, client cert from B: 200 v1
reload({ tls }) did not throw
after reload,  client cert from A: threw ECONNRESET
after reload,  client cert from B: 200 v2
```

The same holds for the `crl` option, which `Bun.serve` honours at start (a revoked client certificate is refused, an unrevoked one from the same CA is accepted) but which `reload()` cannot change. So revoking a client certificate on a running server needs a new listener as well.
