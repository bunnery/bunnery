# Working on {{name}}

Instructions for coding agents (and people) changing this app. It is a Bun
app built on bunnery {{version}}; the packages' documentation is at
https://bunnery.kingsleyweb.net/, and each section has an `llms.txt` an
agent can read (https://bunnery.kingsleyweb.net/llms.txt lists them).

## Layout

{{layout}}

## Rules this app follows

- **Bun runs the TypeScript directly**: no build step. `bun run typecheck`
  checks types with Bun's checker; never add `tsc` for it.
- **Every route validates its input and declares its answers** with
  `validate(schemas, { responses })` from @bunnery/common. The typed client
  is generated from those declarations: after changing a route, run
  `bun run gen:client` and commit `src/client/api.gen.ts`.
- **Settings are read once, in `src/env.ts`**, and checked there. A new key
  goes in `src/env.ts` and in `.env.example` in the same change, with its
  comment block: what reads it, Required or Optional (with the default),
  its values, and an example. A secret never gets a value in `.env.example`,
  only a placeholder and how to make one.
- **Tests run the app in process** through `app.fetch()`, never on a port:
  `createApp()` makes a fresh app for each test.
{{rules}}
- **Before calling a change done**, run every check: `bun run typecheck`,
  `bun run lint`, `bun run format:check`, `bun test` and
  `bun run check:client`.

## The bunnery plugin (optional)

For Claude Code there is a bunnery plugin, a skill that knows these
packages' APIs and their pitfalls. It is optional: the documentation above
says the same things. To install it, from a shell:

```bash
claude plugin marketplace add bunnery/bunnery
claude plugin install bunnery@bunnery
```
