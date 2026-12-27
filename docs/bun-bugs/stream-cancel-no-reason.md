# A served `ReadableStream`'s `cancel()` gets no reason when the client leaves

| | |
|---|---|
| **Bun** | 1.4.2 (`744846f84`), Linux x64 |
| **Status** | Reported upstream as [oven-sh/bun#17175](https://github.com/oven-sh/bun/issues/17175) (closed 2026-09-09) |
| **Fixed in** | Bun 1.4.3 (measured 2026-12-27: the reproduction exits 1 on 1.4.2, 0 on 1.4.3, 1.4.5 and 1.5.0+9749a871a). The workaround in shipped code stays until the packages' `engines.bun` starts at 1.4.3 |
| **Reproduction** | [`stream-cancel-no-reason.ts`](./stream-cancel-no-reason.ts) (exits 1 while present) |
| **Worked around in** | `packages/common/lib/BunResponse.ts`, the streamed body's `cancel` |

## What happens

A client that stops reading a streamed response makes `Bun.serve` cancel
the body's `ReadableStream`. On 1.4.2 `cancel(reason)` is called with
`undefined`; from 1.4.3 it gets the disconnect, an `AbortError`
("The connection was closed.").

```
Bun 1.4.2: cancel() reason: undefined
Bun 1.4.3: cancel() reason: AbortError: The connection was closed.
```

## Why it is a bug

The Streams standard passes the cancel reason through, and a server that
cancels a body because the peer left has one. Without it, a cancel from the
client cannot be told from a cancel with no cause.

## How bunnery works around it

`BunResponse`'s streamed body treats a cancel with a reason as a stream
error on the response (its `abort` and error events). Given none, it takes
the request signal's reason when the signal has aborted, which 1.4.2 sets
for the same disconnect. Covered by `packages/common/__tests__/fetch.test.ts`
("cancelling a streamed body aborts req.signal and closes res, req and
req.socket"), which fails on 1.4.2 without it and passes on 1.4.2 and 1.5.0
with it.
