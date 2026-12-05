# Idle timeout: evidence

Spikes behind [`../../idle-timeout.md`](../../idle-timeout.md), run 2026-12-05
on Bun 1.4.5-canary.1+862278db7, better-auth 1.7.27, React 19 and Google
Chrome, linux-x64, loopback only, against `develop` at `1f448a12`. None
measures speed. Re-run with `bun <file>` from this folder, after
`bun install` at the repository root.

| File | What it shows | Output |
|---|---|---|
| `keepalive.ts` | The real security UI on its Approvals screen, left untouched in Chrome, with better-auth sessions of 60 s (`updateAge` 5 s). Its own 15 s poll **keeps moving the session's row forward** on the server (always 45 s left, never less), but `authOperator` reads the session in process and returns no cookie, so the **browser's cookie still ends** at its first 60 s and the next poll is a `401` | `results-keepalive.txt` |
| `better-auth.ts` | On a request that already has a session: a right TOTP code makes no new session; **the same code is accepted twice; 30 wrong codes lock nothing** without better-auth's rate limiter, and calls through `auth.api` skip that limiter; `auth.api.verifyPassword` makes no session either. A session is found by its id and ended with the internal adapter; with the cookie cache on, `getSession` **still answers it** afterwards. `GET /get-session` through better-auth's own route does renew the browser's cookie | `results-better-auth.txt` |
| `shield.ts`, `shield-app.tsx` | An app rendered through a portal into an element that is taken out of the page and put back: its data leaves the document, React keeps rendering into it, and typed input, selects and an open dialog's fields survive. An open modal dialog loses its top layer and lists lose their scroll position; both are restored by hand | `results-shield.txt` |
| `stream.ts` | An open live stream **outlives the host's session**: 70 s after the host stopped accepting the operator (past the hub's 60 s access re-check) it still delivered a new ban. | `results-stream.txt` |
