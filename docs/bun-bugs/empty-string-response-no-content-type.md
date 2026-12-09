# A served `new Response("")` has no `Content-Type`

| | |
|---|---|
| **Bun** | 1.4.3 (`c6da4a4d3`), 1.4.6-canary.1 (`b05d24ecf`), Linux x64 |
| **Status** | Filed: [oven-sh/bun#50326](https://github.com/oven-sh/bun/issues/50326) (2026-12-09) |
| **Reproduction** | [`empty-string-response-no-content-type.ts`](./empty-string-response-no-content-type.ts) (exits 1 while present) |
| **Worked around in** | `packages/common/lib/BunResponse.ts`, `#respondWithText` |

## What happens

`Bun.serve` writes a `Response` built from a string with
`Content-Type: text/plain;charset=utf-8`, unless the string is empty: then
it writes no `Content-Type` at all. A type set explicitly is written for the
empty body too.

```
new Response("hello")                  content-type: text/plain;charset=utf-8
new Response("")                       content-type: (none)
explicit Content-Type, "" (control)    content-type: text/plain;charset=utf-8
```

## Why it is a bug

The Fetch standard's "extract a body" gives every string body, the empty
one included, the type `text/plain;charset=UTF-8`; Node's
`new Response("").headers.get("content-type")` reports it. The same answer
to `HEAD` gets a type from bunnery (see
[`head-response-loses-implicit-content-type.md`](./head-response-loses-implicit-content-type.md)),
so without the workaround a GET and its HEAD disagree, which RFC 9110 §9.3.2
says they should not.

## How bunnery works around it

`BunResponse` sends a text body with no `Headers` object when no header was
set, relying on Bun for the type. For an empty string (`res.send("")`,
`res.end("")`), `#respondWithText` sets the type on the built response.
Covered by `packages/common/__tests__/emptyBodyContentType.test.ts`
(#1086).

**When it is fixed** (the reproduction exits 0 on the Bun version
`engines.bun` requires), the `response.headers.set` for an empty string in
`#respondWithText` can go. The test stays as the guard.
