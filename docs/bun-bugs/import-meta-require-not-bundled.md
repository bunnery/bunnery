# `bun build` leaves `import.meta.require()` with a constant path unbundled

| | |
|---|---|
| **Bun** | 1.4.6-canary.1 (`b05d24ecf`), Linux x64 |
| **Status** | Filed: [oven-sh/bun#50327](https://github.com/oven-sh/bun/issues/50327) (2026-12-09) |
| **Reproduction** | [`import-meta-require-not-bundled.ts`](./import-meta-require-not-bundled.ts) (exits 1 while present) |
| **Worked around in** | @bunnery/jobs' `packageVersion()` in `lib/api/spec/openapi.ts` and `lib/api/spec/asyncapi.ts` |

## What happens

`bun build` turns `require("../data.json")` into a bundled module, but
leaves `import.meta.require("../data.json")` in the output as a call made at
run time. An executable built with `bun build --compile` then fails with
`Cannot find module '../data.json' from '/$bunfs/root/…'` when it runs
anywhere the file is not, and a package name fails the same way
(`Cannot find package`). `bun build --compile --aot` bundles both.

## Why it is a bug

Bun documents `import.meta.require` as its `require` for ES modules. With a
constant argument the two name the same file, and the bundler follows one and
not the other; `--aot` follows both, so the two compile modes disagree.

## How bunnery works around it

@bunnery/jobs read its own `package.json` (the API documents' default
`info.version`) with `import.meta.require`, and so failed in a compiled
executable. It uses `require` instead. Covered by
`packages/jobs/__tests__/api/compiled.test.ts`, whose negative control builds
the `import.meta.require` form and expects it to fail.

`lib/shared/humanTime.ts` still loads the optional `chrono-node` (and its
`package.json`) with `import.meta.require`, so a `--compile` executable
without `--aot` cannot use the natural-language schedules even when
`chrono-node` is installed (by the reproduction above; not measured on
@bunnery/jobs itself). Not changed
yet: switching it to `require` would bundle `chrono-node` into every bundled
app that has it installed, which wants its own decision.

## Once it is fixed

The workaround can stay (a constant `require` is correct either way). The
negative control in `compiled.test.ts` will start failing: drop it then.
