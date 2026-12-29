# One full gate per batch

The maintainer's rule for running the full pre-merge gate in this repository.
It binds every session and every agent, and every brief an agent is given.

> "Let there be a batched run of the full gate for all the implementations
> and fixes in a batch, not individual agents running the full gate."
> (the maintainer, 2026-12-29)

It restates and tightens two earlier rulings: "one full run, by the
coordinator" (2026-12-17), and "for full checks it has to be done after
multiple agents have handed over their work to the main agent. This was the
rule to avoid waste." (2026-12-24).

## The rule

1. **A batch is gated once.** All the parts of a batch (features, typing
   work, bug fixes, site guides, examples) are stacked in one combined
   worktree, and the full gate runs **once**, there, by the main agent.
2. **No part is gated on its own.** No agent runs the full gate for its own
   part, and neither does the main agent for a single part or a single PR.
3. **Each part still lands as its own PR**, opened and merged on the one
   combined result, with the maintainer's commit, PR and merge consent for
   each step.

Why: one part's full gate takes 20 to 40 minutes of the shared machine, and
every part's gate re-ran most of the same checks. On 2026-12-29 about ten
consumer-checks, matrix columns and suite runs from different agents waited
in the heavy queue at once, at loads of 60 and more on 16 cores.

## What counts as the full gate

These run only in the combined worktree, by the main agent:

- `bun scripts/gate.ts`, in any form;
- `bun scripts/consumer-check.ts`, for any package;
- the Nest and better-auth matrix columns (`scripts/nest-matrix.ts`,
  `scripts/better-auth-matrix.ts`);
- a whole package suite (`bun run test` in a package or in `site/`),
  `bun run test:seeded`, `bun run test:timings`, and @bunnery/jobs' suite
  with its database URLs;
- the examples sweeps (`bun run-all.ts` in an examples directory);
- the all-language executors sweep (`scripts/executors.ts --require all`);
- benchmark and `aot-explain` runs across many entries.

## What an agent runs for its part

The focused checks of what it touched, on both Buns (1.5.0 and the users'
floor, 1.4.2), with a negative control for each new behaviour:

- `bun test <files>` on the touched test files and their neighbours, and any
  test that states the behaviour it changed;
- `bun --check` in the touched projects, `bun scripts/typecheck.ts`;
- `bun run lint` and `bun run format:check` in the touched directories;
- `bun scripts/strict-types.ts`;
- one named example file (`bun examples/<dir>/<file>.ts`);
- for docs: `bun run pages <its pages>`, `bun run snippets`, the site build,
  `bun scripts/build-skill.ts --check` and `bun scripts/docsSync.ts`.

An agent's report ends with **what its part still needs from the full gate**:
which consumer-checks, suites, matrix columns and example directories it
reaches. The main agent runs them at the combine.

A check an agent finished before this rule reached it may be reused at the
combine when the files it read have not changed since, naming its base.

## How a batch is combined and gated

1. **Inventory.** The main agent (or a combiner it briefs) lists every part
   of the batch: its branch and tip, finished or in progress, what it depends
   on, the combine notes for it, and what it needs from the full gate.
2. **Stack.** A worktree `../bunnery-combined-<n>` on a local branch
   `wip/combined-<n>` from `origin/develop`. Each finished part goes in as its
   own signed commits, in dependency order, so it can still become its own
   PR. Conflicts are resolved by the parts' combine notes; a fix the combine
   itself needs is its own `chore(combine): …` commit.
3. **Gate once.** `bun scripts/gate.ts` in the combined worktree, plus any
   check a part listed that the gate does not run (the executors sweep, a
   page's live re-check).
4. **Route failures.** Each failure goes to the agent whose part it is. After
   its fix, the main agent re-runs only what the fix affects, and says so.
5. **Land.** Each part's PR is opened and merged on that one result, in
   stack order, each with the maintainer's consent.

Parts still in progress when the rest are ready either wait for the batch or
go to the next batch; they are never gated on their own.

## Parts that stay private

A part that fixes, or describes, a security bug whose fix is not yet on npm
(including a site guide that shows the fixed behaviour) is gated with the
batch but is never pushed to a public branch. It lands through the private
advisory route once the fix is released.

## Briefing agents

Every brief names this file. A brief never asks an agent to run any check in
[What counts as the full gate](#what-counts-as-the-full-gate), even for
"one last check" or after a rebase.
