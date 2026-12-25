# `@bunnery/ui/idle` examples

Runnable examples for the idle timeout of
[`@bunnery/ui`](../../../packages/ui/README.md#the-idle-timeout-over-your-own-app-idlemount):
@bunnery/security's idle timeout (sign out or lock an inactive operator)
over a page of your own, with the security UI's warning popup, lock
screen and signed-out screen.

Each file is a script that checks what it shows with
[`../jobs/shared/check.ts`](../jobs/shared/check.ts), so a wrong answer fails
it. Both drive headless Chrome through `Bun.WebView` against a real
`createSecurityApi()` ([`helpers/control-plane.ts`](./helpers/control-plane.ts),
whose clock is the example's, so two idle minutes take none), and skip
visibly without Chrome (`BUN_CHROME_PATH` points at one).

```bash
cd examples/ui/idle
bun 01-mount/over-your-app.ts             # mountIdleTimeout() over a page with no React
bun 02-embed/idle-timeout-component.ts    # <IdleTimeout> around your own React app
bun run-all.ts                            # every example; prints ok / FAIL
```

The mount is a prebuilt module with React bundled in, which a published
install has under `@bunnery/ui`'s `dist/idle/`. This repository does not
keep that folder, so the examples build it first with the package's own
`scripts/build.ts --ui idle --out <temporary folder>`, and remove it after.

| Example | What it shows |
|---|---|
| [`01-mount/over-your-app.ts`](./01-mount/over-your-app.ts) | `mountIdleTimeout()` from `@bunnery/ui/idle/mount` over a page that uses no React: twenty seconds left on the server, so the warning opens with its `0:20` countdown over the app, which stays in the page, the screens in their own `<body> > [data-bun-ui="idle"]`; "Stay signed in" closing it and the server counting two minutes again; three minutes away and `idle.report("navigation")`, so the lock screen ("Back office is locked", "Signed in as …", a `current-password` field) takes the app's element out of the page and `onCoveredChange` hears it; a wrong password answered with the tries left, the right one putting the app back with what was typed; `setLocale("fr")` and `idle.refused("locked")` locking it in French from `messages`, `lang` on the screens' root and never on the page; "Sign out instead" running the host's `end` and `onSignedOut`, the app staying out; and `unmount()` putting it back and removing the screens |
| [`02-embed/idle-timeout-component.ts`](./02-embed/idle-timeout-component.ts) | `<IdleTimeout>` from `@bunnery/ui/idle/embed` around a host React 19 app (`helpers/embed-host.tsx`), bundled with the host's own React and TanStack Query: the app rendered from the first answer, `useIdleTimeout()` inside it reading `covered: false`, the accent from a `theme` object on the screens' root; a lock the host's API reported (`idle.refused("locked")`) taking the app out of the page while its React state and cached query stay, the screens a portal outside the host's tree, and `onCoveredChange` hearing both changes; `idle.signOut()` running the host's `end` and resetting the host's `queryClient` (its active query fetched afresh); and a `queryClient` without `resetQueries()` thrown as a `TypeError` to the host's error boundary |
