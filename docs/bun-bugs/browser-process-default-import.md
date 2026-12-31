# A browser build refuses `import process from "node:process"`

| | |
|---|---|
| **Bun** | 1.4.2 and 1.5.0 (`9749a871a`), Linux x64 |
| **Status** | Filed: [oven-sh/bun#51904](https://github.com/oven-sh/bun/issues/51904) (2026-12-30) |
| **Reproduction** | [`browser-process-default-import.ts`](./browser-process-default-import.ts) (exits 1 while present) |
| **Worked around in** | @bunnery/ui's `__tests__/security/server/bundle-safety.test.ts` (`"negative control: a value import of bun-auth is caught"`) |

## What happens

`Bun.build({ target: "browser" })` (and `bun build --target browser`) fails
on a module with `import process from "node:process"` (or `from "process"`):

```
error: Browser polyfill for module "node:process" doesn't have a matching export named "default"
```

`import * as process from "node:process"` and `import { nextTick } from
"node:process"` build.

## Why it is a bug

`node:process` has a default export in Node and in Bun at run time, and the
polyfill Bun substitutes is a CommonJS module, whose `module.exports` a
default import reads everywhere else.

## How bunnery works around it

None of bunnery's browser entries reach `node:process`. The bundle-safety
negative control builds a deliberately wrong browser bundle, a value import
of @bunnery/auth's server side, which reaches @bunnery/common's
`lib/utils/lazyDeps.ts` (`import process from "node:process"`); since that
module arrived the build failed before the markers it tests were read. The
control leaves `node:process` external, so the build goes on.

## Once it is fixed

Remove `external: ["node:process"]` from that control.
