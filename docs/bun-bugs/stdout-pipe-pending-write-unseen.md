# On a pipe, `process.stdout` reports nothing pending while a write is, so `process.exit()` cuts the output off

| | |
|---|---|
| **Bun** | 1.4.5-canary.1 (`862278db7`), Linux x64 |
| **Status** | Same root cause as [oven-sh/bun#46187](https://github.com/oven-sh/bun/issues/46187) (`child.stdin`); our case [commented](https://github.com/oven-sh/bun/issues/46187#issuecomment-7500086855) (2026-12-08) |
| **Reproduction** | [`stdout-pipe-pending-write-unseen.ts`](./stdout-pipe-pending-write-unseen.ts) (exits 1 while present) |
| **Worked around in** | @bunnery/client's `bun-client` bin (`lib/codegen/cli.ts`, `flushingWriter`) |

## What happens

When stdout is a pipe, a large `process.stdout.write()` returns `false`,
yet `process.stdout.writableLength` is `0` and `writableNeedDrain` is
`false`. So "wait for `drain` if anything is pending" waits for nothing. An
empty `process.stdout.write("", cb)` also calls back before the earlier
write is flushed. A `process.exit()` after either check delivers only part
of the output: 128 KiB to about 750 KiB of 4 MiB, measured.

## Why it is a bug

Node reports the pending bytes (`writableLength` 4194305,
`writableNeedDrain` true) and calls an empty write's callback after the
earlier writes, so both checks are a safe way to exit with the output
complete. Bun has the same API and breaks both.

## How bun-node works around it

The `bun-client` bin ends its process once a command is done (a `--module`
may have started a server). It waits for the callback of its **last real
write** to each stream, which Bun does call after that write is flushed.
Covered by @bunnery/client's `__tests__/codegen/cli.test.ts` ("delivers all of a
module larger than a pipe's buffer to stdout"): with the wait removed, it
received 438528 of 737196 bytes.

## Once it is fixed

Nothing has to go: waiting on the last write's callback is correct on Node
and on a fixed Bun.
