# A `Response` made of an async iterable is read without end once its `body` is read from JavaScript

| | |
|---|---|
| **Bun** | 1.4.2 (`744846f8`), Linux x64. Fixed in 1.4.3 (`c6da4a4d`) |
| **Status** | Fixed by [oven-sh/bun#41757](https://github.com/oven-sh/bun/pull/41757) (merged 2026-09-08), which closed [#18315](https://github.com/oven-sh/bun/issues/18315) (`cancel` of a direct stream). An earlier attempt at the unbounded loop: [#36092](https://github.com/oven-sh/bun/pull/36092). Nothing to file |
| **Fixed in** | Bun 1.4.3 (measured 2026-12-19 on 1.5.0+9749a871a: the reproduction exits 0 on 1.4.3, 1.4.4, 1.4.5 and 1.5.0). The workaround in shipped code stays until the packages' `engines.bun` starts at 1.4.3; workarounds in tests and examples went with the development floor of 1.5.0 |
| **Reproduction** | [`async-iterable-body-no-backpressure.ts`](./async-iterable-body-no-backpressure.ts) (exits 1 while present; its sources end after 10 MB) |
| **Worked around in** | `packages/common/lib/iterableBody.ts`, `iterableBodyStream`, used by `BunResponse.send` |

## What happens

`new Response(body)`, where `body` is an async generator, another async
iterable or a Node `Readable`, has a `body` stream. Reading one chunk of it
from JavaScript makes Bun 1.4.2 take every chunk the source will ever give,
and keep them in memory. Cancelling the reader does not stop it, and the
iterator's `return()` is never called, so a `Readable` is not destroyed and a
generator's `finally` does not run.

```
Bun 1.4.2
an async generator           read 10000 chunks for one, 10000 after cancel(); return() not called
a pull stream (control)      read 2 chunks for one, 2 after cancel(); return() called
```

An endless source takes all the memory there is: a test of @bunnery/nest that
read one chunk of one and cancelled grew a process to 49 GB.

The same `Response` written to a socket by `Bun.serve` is not affected: the
source waits for a client that stops reading, and is returned when it leaves.

## Why it is a bug

The body is a `ReadableStream`, whose contract is that its source is pulled
only while its queue has room (WHATWG Streams,
`ReadableStreamDefaultControllerShouldCallPull`) and that `cancel()` reaches
the source. `ReadableStream.from(asyncIterable)` in the same standard pulls
with a high-water mark of 0 and calls `return()` on a cancel.

## How bunnery works around it

`res.send()` puts an async iterable, an `async function*` or a `Readable`
behind a `ReadableStream` with `pull` and `cancel`, and gives that to
`Response`. It matters wherever a body is read in the process rather than by
`Bun.serve`: `adapter.fetch()` and `router.fetch()`, and the `compression()`
middleware, which reads the body of a served response. @bunnery/nest's replies
(`StreamableFile` among them) go through `res.send()` too.

Covered by `packages/common/__tests__/iterableBody.test.ts` and
`packages/nest/__tests__/httpAdapter.test.ts` ("reply() streams an empty
source, and destroys the source when the client cancels"), whose sources
refuse to be read past 1,000 chunks. On Bun 1.4.3 and later they pass without
the workaround, all but the one for the async context.

**When `engines.bun` requires 1.4.3 or later**, `iterableBodyStream` can go and
`send()` can hand the iterable to `Response` again. Check first what else it
gives: the source of a served body runs in the async context it was sent in
(`AsyncLocalStorage`), which Bun's own reading of an iterable loses, and a
source that fails right after a chunk always reaches a client as a body cut
off.
