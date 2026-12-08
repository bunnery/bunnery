# `Bun.WebView#resize()` rejects on a Chrome view that has not navigated

| | |
|---|---|
| **Bun** | 1.4.5-canary.1 (`862278db7`), Linux x64, Chrome 158 |
| **Status** | Filed: [oven-sh/bun#49900](https://github.com/oven-sh/bun/issues/49900) (2026-12-02) |
| **Reproduction** | [`webview-resize-before-navigate.ts`](./webview-resize-before-navigate.ts) (exits 1 while present) |
| **Worked around in** | @bunnery/ui's `__tests__/security/e2e/responsive.e2e.test.ts` and `screens.e2e.test.ts` (`beforeAll`) |

## What happens

On a fresh Chrome-backed `Bun.WebView`, `view.resize(width, height)` rejects
with `'Emulation.setDeviceMetricsOverride' wasn't found`. After one
`navigate()`, the same call resizes the view (`innerWidth` follows).

## Why it is a bug

`resize()` is documented with no precondition, and the constructor's
`width`/`height` size a fresh view. The error names a CDP method Chrome
supports, so it reads like a protocol or version mismatch.

## How bun-node works around it

The responsive e2e opens a screen once before its first `resize()`, and
the security layout e2e (`screens.e2e.test.ts`) navigates its view once in
`beforeAll`: under `bun test --randomize` its traffic chart test, which
resizes first, could run first (seed 1412955 failed it).

## Once it is fixed

Drop that first `open()` from the responsive test's `beforeAll`, and the
first `navigate()` from the layout test's.
