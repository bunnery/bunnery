# `@bunnery/ui` examples

Runnable examples for [`@bunnery/ui`](../../packages/ui), one
folder per UI, mirroring the package's subpaths:

| Folder | UI | Runner |
|---|---|---|
| [`jobs/`](./jobs/README.md) | `@bunnery/ui/jobs`: the @bunnery/jobs management UI | `bun jobs/run-all.ts` |
| [`security/`](./security/README.md) | `@bunnery/ui/security`: the @bunnery/security management UI | `bun security/run-all.ts` |
| [`auth/`](./auth/README.md) | `@bunnery/ui/auth`: the sign-in pages over better-auth | `bun auth/run-all.ts` |
| [`docs/`](./docs/README.md) | `@bunnery/ui/docs`: the docs viewer mounted in your page, its language and its theme, and its screens in a host's own React bundle (`/docs/embed`) | `bun docs/run-all.ts` |
| [`idle/`](./idle/README.md) | `@bunnery/ui/idle`: the idle timeout over your own app | `bun idle/run-all.ts` |

The folders are one project: one `package.json`, one `tsconfig.json`
(checked by `bun scripts/typecheck.ts` from the repo root) and the root's
lint and format rules.

```bash
cd examples/ui
bun jobs/run-all.ts        # every jobs example; prints ok / skip / FAIL
bun security/run-all.ts    # every security example
bun auth/run-all.ts        # every sign-in pages example
bun idle/run-all.ts        # every idle timeout example
bun docs/run-all.ts        # every docs viewer example
bun run lint && bun run format:check
```
