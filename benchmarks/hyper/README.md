# Hyper, the benchmark target

[Hyper](https://hyperjs.ai) ([pontusab/hyper](https://github.com/pontusab/hyper),
MIT, its licence in [`LICENSE-hyper`](LICENSE-hyper)) as a target of
`../wrk.ts` and `../coldstart.ts` (target `hyper`).

Hyper is not installed as a package: `hyper init` copies the framework's
source into the app (`src/hyper/core/`), and the app imports it through the
`@hyper/*` alias of `tsconfig.json`. So this directory is a Hyper app of its
own, like `../bunavel/`: its own `package.json`, lockfile and `tsconfig.json`
(Hyper's compiler options, which the vendored source is written for), and the
target is served, built and compiled from here.

| File | What it is |
|---|---|
| `src/hyper/core/**` | the vendored framework, as the CLI wrote it. **Never edited by hand**, and left out of `bun lint` and `bun fmt` (the root `bunfig.toml`) |
| `hyper.lock.json` | what the CLI installed: the `core` component's version and a SHA-256 per file. `../__tests__/hyperLock.test.ts` recomputes every hash and fails on a changed, missing or unlisted file |
| `hyper.config.json` | the CLI's settings (`baseDir`, `alias`), as `hyper init` wrote them |
| `scenarios.ts` | the shared route set (`../scenarios/shared.ts`) as a Hyper app, with Hyper's defaults |
| `package.json` | `@types/bun` for the type check and `@usehyper/cli` (the `hyper` command), both exact; no install scripts run (`trustedDependencies: []`). The target itself needs no install to run |

## How it was made

On 2026-12-23, with Bun 1.5.0, in a scratch folder outside the repository:

```bash
bun create hyper@1.3.1 hyper-app --template minimal --dir . --yes --no-install --no-git --no-agent-rules
```

(`--yes`, not `-y`: `bun create` refuses short flags it does not know before
it hands them to the template, oven-sh/bun#7114.) Then `src/hyper/`,
`hyper.config.json` and `hyper.lock.json` were copied here; the template's
`src/app.ts` and test were not. `bunx hyper diff` here reports
`31 clean, 0 drifted` against the registry.

**The version alone does not identify the copy.** Hyper republished `core`
1.4.0 on 2026-12-23 with different source under the same version (seven files
differ from a copy made that morning, after commits such as "fix(core,effect):
always pass request context regardless of handler arity"). The hashes in
`hyper.lock.json` are what pin it, so a result quotes the lock, not only the
version.

## Updating it

```bash
cd benchmarks/hyper
bun install --frozen-lockfile
bunx hyper diff          # what the registry has that the copy does not
bunx hyper update core --yes   # rewrites src/hyper/core/ and hyper.lock.json
cd .. && bun test        # the lock and the files agree
```

The new files and the new lock land in one commit, and a changed framework
is a new benchmark run before any figure is quoted again.
