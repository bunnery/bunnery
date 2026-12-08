# `Request#credentials` always reads `"include"`

| | |
|---|---|
| **Bun** | 1.4.5-canary.1 (`862278db7`), Linux x64 |
| **Status** | Filed: [oven-sh/bun#49880](https://github.com/oven-sh/bun/issues/49880) (2026-12-02); first reported as [#17052](https://github.com/oven-sh/bun/issues/17052) on 1.2.2 |
| **Reproduction** | [`request-credentials-ignored.ts`](./request-credentials-ignored.ts) (exits 1 while present) |
| **Worked around in** | @bunnery/auth's `__tests__/client/client.test.ts` ("the credentials mode") |

## What happens

`new Request(url, { credentials })` reads back `"include"` whatever
`credentials` was: `"same-origin"`, `"omit"`, `"include"` or left out. A copy,
`new Request(request)`, reads `"include"` too.

## Why it is a bug

The Fetch Standard sets a request's credentials mode from the init, and
`"same-origin"` when the init has none; Node.js and browsers do. A library
that builds a `Request` with a chosen mode cannot be checked on Bun through
the `Request` it built.

## How bun-node works around it

@bunnery/auth's `createAuthClient` defaults @bunnery/client's `credentials` to
`"include"`. Its test cannot read that from the request the client sends, so
it records the init the client gives the `Request` constructor (a `Proxy`
over `globalThis.Request` for the duration of one call), with a negative
control that sets `"same-origin"`.

## Once it is fixed

Assert on `request.credentials` of the request the client's `fetch`
receives, and drop the `Proxy`.
