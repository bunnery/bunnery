# Bun's WebSocket client ignores `tls.serverName` and checks the URL's host

| | |
|---|---|
| **Bun** | 1.4.2 (`744846f8`) and 1.4.3 (`c6da4a4d`), Linux x64 |
| **Status** | Not filed: fixed before it was found. Searched oven-sh/bun for "WebSocket serverName" and similar on 2026-12-26; nearest is [#43635](https://github.com/oven-sh/bun/issues/43635) (`checkServerIdentity`, closed), a different option |
| **Fixed in** | Bun 1.4.4 (measured 2026-12-26: the reproduction exits 1 on 1.4.2 and 1.4.3, 0 on 1.4.4 and 1.5.0) |
| **Reproduction** | [`websocket-ignores-tls-server-name.ts`](./websocket-ignores-tls-server-name.ts) (exits 1 while present; needs `openssl`) |
| **Worked around in** | @bunnery/jobs' `wss:` binding refuses `tls.serverName` below Bun 1.4.4: `wssServerNameProblem()` (`lib/providers/ws/facet.ts`), checked when a remote worker is created (`lib/queue/endpoint/target.ts`) and when the facet opens a socket to a url a provider located |
| **Guarded by** | @bunnery/jobs' `__tests__/remote/remote-websocket.test.ts`, "tls.serverName on a wss: url", on Bun 1.4.2 and 1.5.0; `examples/jobs/09-integrations/remote-websocket-failures.ts`, step 4 |

## What happens

A server's certificate covers `127.0.0.1` and `media.test`. A client opens
`wss://127.0.0.1:<port>/` with `tls: { ca, serverName: "elsewhere.test" }`:

```
1.4.2 { covered: "opened", elsewhere: "opened", viaFetch: "error: TypeError: ERR_TLS_CERT_ALTNAME_INVALID …" }
1.4.4 { covered: "opened", elsewhere: "error: … TLS handshake failed: Hostname/IP does not match certificate's altnames", viaFetch: "error: … ERR_TLS_CERT_ALTNAME_INVALID …" }
```

On 1.4.2 and 1.4.3 the socket opens: the certificate is checked against the
URL's address, not the name given. `fetch` with the same options refuses it
on every version.

## Why it is a bug

`serverName` is the name the peer's certificate must carry (Node's
`tls.connect` `servername`, which Bun's `fetch` honours). A client pinned to
a name with a URL by address accepts any certificate the CA issued for that
address, whatever name it carries, which is what pinning the name was meant
to stop.

## What to remove once it is fixed

When the minimum Bun (`engines.bun`) is 1.4.4 or later: `wssServerNameProblem`
and its two checks, the README sentence in @bunnery/jobs' WebSocket section
and in its `tls` row, the tests' "refused" cases, and step 4 of the example.
