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
- [What it can add](#what-it-can-add)
- [Dependencies](#dependencies)
- [What it exports](#what-it-exports)

## Requirements

The command runs on Bun 1.4.2 or later. The app it makes needs Bun 1.5.0 or
later, for the `bun lint` and `bun fmt` its scripts run (`bun upgrade`).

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

The root entry describes what an app can be made of, for a tool that drives
the command:

- `BASES`, `MODULES`, `CORE`: each base, module and part of the core, with a
  one-line summary; a module also lists the modules it brings in.
- `BASE_NAMES`, `MODULE_NAMES`, `CORE_NAMES`, and the guards `isBaseName`,
  `isModuleName`, `isCoreName`.
- The types `BaseName`, `ModuleName`, `CoreName`, `BaseInfo`, `ModuleInfo`,
  `CoreInfo`.
