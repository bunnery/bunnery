# `bun install --frozen-lockfile` passes when a workspace's peer range changed

| | |
|---|---|
| **Bun** | 1.4.5-canary.1 (`862278db7`), Linux x64 |
| **Status** | Filed upstream: [oven-sh/bun#50232](https://github.com/oven-sh/bun/issues/50232) (2026-12-08) |
| **Reproduction** | [`frozen-lockfile-ignores-peer-range.ts`](./frozen-lockfile-ignores-peer-range.ts) (exits 1 while present) |
| **Worked around in** | a guard: [`scripts/__tests__/lockPeers.test.ts`](../../scripts/__tests__/lockPeers.test.ts) (`bun run test:scripts`) fails while a workspace's peers in `bun.lock` differ from its `package.json` |

## What happens

`bun.lock` records each workspace's `peerDependencies` ranges. When one
changes in a workspace's `package.json` and nothing else does,
`bun install --frozen-lockfile` reports no changes and exits 0, leaving the
old range in the lock:

```
bun install v1.4.5-canary.1 (862278db7)

Done! Checked 2 packages (no changes) [1.00ms]
bun.lock's range after it: ^5.0.0
bun.lock's range after a plain bun install: ^5.0.0 || ^7.0.0
```

The next plain `bun install` rewrites the lock with the new range. A change to
a `dependencies` range is refused with `lockfile had changes, but lockfile is
frozen`, and when one comes in the same edit, the note that comes with it
names the peer change too, so the range is compared, but only once something
else has changed.

## Why it matters here

Every gate installs `--frozen-lockfile` to prove the committed lock matches
the manifests. A change to a package's peer range (#1068 widened the nine
packages' optional `typescript` peer to `^7.0.0`) passes that gate with a
stale `bun.lock`, and the next developer's plain install then changes the
lock in a commit that has nothing to do with it.

## What to do until it is fixed

After changing any `peerDependencies` range or `peerDependenciesMeta`, run a
plain `bun install` at the root and commit the `bun.lock` change with the
manifest change. #1068 did. `scripts/__tests__/lockPeers.test.ts` holds every
workspace to it: it compares each workspace's `peerDependencies` and optional
peers in `bun.lock` with its `package.json`, and its failure says to run a
plain `bun install` and commit `bun.lock`.

## Once it is fixed

When the reproduction exits 0, a frozen install catches a stale peer range by
itself: remove `scripts/__tests__/lockPeers.test.ts` and this report.
