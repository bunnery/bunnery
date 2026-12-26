# `@bunnery/create` examples

Runnable examples for [`@bunnery/create`](../../packages/create), the
package behind `bun create bunnery`: `scaffold()` called from a script, with
each of its refusals, and the command run as a user runs it, with each option
and exit code.

Each file is a script. Its opening comment says what it shows and how to run
it; its output narrates what happened, and the `✓` lines are assertions (a
failed one exits non-zero, so `run-all.ts` reports it). Each option is shown
beside a negative control: the same run without it, which must differ.

```bash
cd examples/create
bun 01-scaffold/scaffold.ts        # start here
bun run-all.ts                     # every example; prints ok / skip / FAIL
bun run-all.ts 02                  # only folder 02-*
```

No install step and no setting: the examples use the workspace package
through the repo's root `node_modules`, and every app is made in a temporary
folder, removed at the end. Nothing is installed or fetched: the command runs
with `--no-install --no-git`. A new app's install, typed client, tests and
start are checked by the package's scaffold matrix
(`cd packages/create && bun run matrix`), and the guide is
[Start a new app](https://bunnery.kingsleyweb.net/start/new-app/).

### 01 — Scaffold

| File | Shows |
|---|---|
| [`scaffold.ts`](./01-scaffold/scaffold.ts) | `scaffold({ dryRun: true })` listing the files and writing nothing; the default app (@bunnery/common with @bunnery/security, the bunnery packages at this release, `.gitignore` under its real name, `AGENTS.md`, a `.env.example` with no value set); `agentRules: false`, `env: true` (the same keys, defaults filled in) and `without: ["security"]`; the package name made from the directory (`renamedFrom`); `not-empty`, then `force`; `unknown-name` (beside `isModuleName()`), `refused-set`, `bad-directory` twice, each before anything is written; and every package and base either made or refused as `not-available` |

### 02 — The command

| File | Shows |
|---|---|
| [`options.ts`](./02-cli/options.ts) | `--version` and `--help`; a run with no terminal taking the defaults and printing the command that asks nothing, and `--yes` without that note; a wrong option, `-y` and an unknown package exiting 2 with nothing written; `--no-interactive` needing the directory; `--dry-run`; `--json` for a result and for a refusal; `--with <list>` and one flag each (and `--with all`) choosing the same app; a directory with files exiting 1, then `--force`; `--env`, `--no-agent-rules` and `--without security`; `--ui --without security` with no jobs refused, naming both ways out |
