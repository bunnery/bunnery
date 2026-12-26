# @bunnery/create

> **Being built.** This package is new in 4.4.0, and its parts land one by
> one. This README describes what has landed.

`bun create bunnery` makes a new Bun app with the bunnery packages wired in:
a tested hello-world API on @bunnery/common, defended by @bunnery/security
from its first request, with a typed client generated from the app itself.
Background jobs, a cache, SQL, sign-in, admin dashboards and end-to-end
encryption come in by choice, and the app can be a NestJS one instead.

## Contents

- [Requirements](#requirements)
- [What a new app has](#what-a-new-app-has)
- [What it can add](#what-it-can-add)
- [Dependencies](#dependencies)
- [What it exports](#what-it-exports)

## Requirements

The command runs on Bun 1.4.2 or later. The app it makes needs Bun 1.5.0 or
later, for the `bun lint` and `bun fmt` its scripts run (`bun upgrade`).

## What a new app has

- `src/app.ts`: `createApp()`, which builds the server, installs
  @bunnery/security ahead of every route, and declares the routes with their
  schemas; `src/server.ts` starts it.
- `src/env.ts`: every setting, checked when the app starts. A missing or
  invalid one stops it with a message naming the key; `.env.example`
  documents each.
- `src/security.ts`: the request defence, with a sign-in route under a
  limit of five tries a minute per address.
- `src/client/`: a typed client for the app's own routes, its map generated
  from them by `bun run gen:client` and checked by `bun run check:client`.
- `test/`: tests that run the app without a socket (`app.fetch()`), the
  typed client included.
- `README.md`, `AGENTS.md` (instructions for coding agents; leave it out
  with `--no-agent-rules`), `bunfig.toml` with the same lint rules as the
  bunnery packages, `tsconfig.json` and `.gitignore`.

Its `package.json` names the bunnery packages at the release the command
comes from (`^4.4.0` from 4.4.0), and needs Bun 1.5.0 or later. The command
never writes a secret: `.env.example` leaves every value empty, and `--env`
writes a `.env` beside it with the defaults filled in and the secrets left
for you.

## What it can add

| Module | Package | What it gives the app |
| --- | --- | --- |
| `jobs` | @bunnery/jobs | background jobs, schedules and queues |
| `cache` | @bunnery/cache | a cache for values and whole responses |
| `sql` | @bunnery/sql | a SQL database with its schema kept in step |
| `auth` | @bunnery/auth | sign-up, sign-in and sessions with better-auth (brings `sql`) |
| `ui` | @bunnery/ui | admin dashboards: the security console, and the jobs console with `jobs` |
| `encryption` | @bunnery/encryption | requests and replies encrypted end to end with public keys |

Every app has @bunnery/security unless it is left out. The base is a
@bunnery/common server by default, or a NestJS app on @bunnery/nest.

## Dependencies

One: [`@clack/prompts`](https://www.npmjs.com/package/@clack/prompts), which
draws the questions the command asks at a terminal. It is pinned to one
exact version, so a release of it never changes what a published version of
this package does, and it is loaded only when the command asks something:
a run with every answer given loads none of it.

## What it exports

The root entry makes an app without the command, for a script or a test,
and describes what an app can be made of:

- `scaffold(options)` makes the app in `options.directory` and resolves a
  `ScaffoldResult`: the package name, the base, modules and core, the files,
  the dependencies, and the next steps. It writes files only: installing,
  generating the typed client's map and `git init` are the command's. With
  `dryRun: true` it writes nothing and says what it would write. It refuses
  a directory that has files in it unless `force` is set, a path that
  climbs out with `..`, an unknown name, and the `ui` module without
  security and without `jobs`, throwing a `ScaffoldError` whose `code` says
  which (`"bad-directory"`, `"not-empty"`, `"unknown-name"`,
  `"refused-set"`, `"not-available"`) before anything is written.

  ```ts
  import { scaffold } from "@bunnery/create";

  const app = await scaffold({ directory: "my-app", modules: ["jobs"] });
  console.log(app.files, app.nextSteps);
  ```

- `BASES`, `MODULES`, `CORE`: each base, module and part of the core, with a
  one-line summary; a module also lists the modules it brings in.
- `BASE_NAMES`, `MODULE_NAMES`, `CORE_NAMES`, and the guards `isBaseName`,
  `isModuleName`, `isCoreName`.
- The types `BaseName`, `ModuleName`, `CoreName`, `BaseInfo`, `ModuleInfo`,
  `CoreInfo`, `ScaffoldOptions`, `ScaffoldResult`, `ScaffoldFile`,
  `ScaffoldErrorCode` and `ImpliedModule`.
