# A `Response` rebuilt from a string-backed one's body, or one whose `body` was read, is served as `application/octet-stream`

| | |
|---|---|
| **Bun** | 1.4.2 (`744846f84`) to 1.4.5, Linux x64 |
| **Status** | Not filed: fixed in the current release. No upstream issue found (searched 2026-12-27) |
| **Fixed in** | Bun 1.5.0 (measured 2026-12-27 on 1.5.0+9749a871a: the reproduction exits 1 on 1.4.2, 1.4.3 and 1.4.5, 0 on 1.5.0). The workaround in shipped code stays until the packages' `engines.bun` starts at 1.5.0 |
| **Reproduction** | [`rebuilt-response-loses-body-type.ts`](./rebuilt-response-loses-body-type.ts) (exits 1 while present) |
| **Worked around in** | `packages/common/lib/BunResponse.ts`, `clonedPassThrough` (`passThroughResponse`) |

## What happens

`new Response("hi")` is served with `Content-Type: text/plain;charset=utf-8`,
though the type is in no header of the object (see
[`response-headers-miss-body-content-type.md`](./response-headers-miss-body-content-type.md)).
On 1.4.x two things lose it, and the response goes out as
`application/octet-stream`:

```
ok    new Response(string) (control)   text/plain;charset=utf-8
LOST  rebuilt from its body            application/octet-stream
LOST  its body read, sent itself       application/octet-stream
ok    clone() (the workaround)         text/plain;charset=utf-8
```

- `new Response(source.body, { headers: source.headers })`: the body is now
  a stream, and the string's type was never a header to copy.
- Reading `source.body` and sending `source` itself: the getter turns the
  body into a stream there too.

`source.clone()` keeps the type, without reading `source.body`.

## Why it is a bug

The same object is served with two different media types depending on
whether its `body` getter ran. Fetch says a `Response` made from a string
has `Content-Type: text/plain;charset=UTF-8` in its header list from the
start, so a copy of its headers would carry it.

## How bunnery works around it

`res.send(response)` (and a returned `Response`) writes a copy of the
given `Response` with the request's own headers added, so a `Response` kept
and sent again goes out each time with only that request's headers. The copy
was a rebuild from `source.body`, which on 1.4.x answered a plain
`res.send(new Response("x"))` as `application/octet-stream`. On a Bun before
1.5.0 the copy is now `source.clone()`, the request's headers appended to the
clone's, and `source`'s body then cancelled, as a rebuild spends it (a second
send of it still throws). Covered by `__tests__/returnValues.test.ts`
(`Response: 202 text/plain;charset=utf-8`) and
`__tests__/sharedResponse.test.ts`, on 1.4.2 and 1.5.0.

**When the packages require 1.5.0**, `clonedPassThrough` and
`REBUILT_BODY_LOSES_TYPE` go; the tests above stay as the guard.
