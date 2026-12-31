# The bunnery skill for coding agents

An agent skill that teaches a coding agent how to build apps with the fourteen
`@bunnery/*` packages on Bun: HTTP routes with Express 5 semantics and typed
validation, NestJS on Bun, background jobs, caching, request defence,
better-auth sign-in, typed clients and the browser UIs.

It is written in the open [Agent Skills](https://agentskills.io) format, so
any agent that reads skills can use it, and packaged as a Claude Code plugin.

## Install it in Claude Code

Inside a Claude Code session:

```text
/plugin marketplace add bunnery/bunnery
/plugin install bunnery@bunnery
```

Or from your shell:

```bash
claude plugin marketplace add bunnery/bunnery
claude plugin install bunnery@bunnery
```

The skill loads by itself when a task uses a `@bunnery/*` package. You can
also call it by name: `/bunnery:bunnery`.

To update it later, run `/plugin marketplace update bunnery`.

## Use it with another agent

The skill is the folder `skills/bunnery/`: a `SKILL.md` and a
`references/` folder with one file per package. Copy that folder to wherever
your agent reads skills from (for Claude Code without the plugin,
`~/.claude/skills/bunnery/` or `.claude/skills/bunnery/` in a project).

## What it holds

- `skills/bunnery/SKILL.md`: which package does which job, the core idioms
  with small working examples, and the mistakes agents make most.
- `skills/bunnery/references/<package>.md`: one per package. How it works
  and its pitfalls, then its install notes, every name each entry exports,
  and links to every page of its documentation.

The full documentation is at <https://bunnery.kingsleyweb.net>. Every page
also has a Markdown copy at its address with the last `/` replaced by `.md`
(`/jobs/retries/` is at `/jobs/retries.md`), and
<https://bunnery.kingsleyweb.net/llms.txt> lists them all.

## License

MIT, like the packages.
