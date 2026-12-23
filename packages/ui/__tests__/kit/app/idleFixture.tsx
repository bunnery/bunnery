/**
 * The page the idle guard's e2e drives in Chrome (`__tests__/kit/e2e/
 * idle.e2e.test.ts`): a small admin screen of no UI in particular (a header
 * with a nav, a list holding an IP address, a form, a long list to scroll,
 * a kit `Dialog` with a field: `./idleFixtureScreen.tsx`) inside an `IdleGuard`, over the fake server
 * the DOM tests use (`./idleServer.ts`). The setting comes from the query:
 * `onExpire`, `unlockWith`, `timeout` and `warn` (ms). The test reaches the
 * fake and the tracker on `window.__idle`.
 *
 * Built by the e2e with `Bun.build`; never imported by a test file.
 */
import type { IdleUnlockWith } from "../../../app/kit/idle/types";
import { createRoot } from "react-dom/client";
import { IdleGuard } from "../../../app/kit/idle/IdleGuard";
import { createIdleTracker } from "../../../app/kit/idle/tracker";
import { Bans } from "./idleFixtureScreen";
import { FakeIdleServer } from "./idleServer";
import "../../../app/kit/styles/tokens.css";
import "../../../app/kit/styles/base.css";
import "../../../app/kit/components/components.css";
// The idle screens' styles: a page entry imports them, never the guard.
import "../../../app/kit/idle/idle.css";

declare global {
  interface Window {
    /** What the e2e reaches. */
    __idle: {
      /** The fake server. */
      server: FakeIdleServer;
      /** The tracker. */
      tracker: ReturnType<typeof createIdleTracker>;
      /** The page's renders, so a test can tell a remount. */
      renders: number;
    };
  }
}

const params = new URLSearchParams(window.location.search);
const server = new FakeIdleServer({
  timeoutMs: Number(params.get("timeout") ?? 15 * 60_000),
  warnBeforeMs: Number(params.get("warn") ?? 60_000),
  onExpire: params.get("onExpire") === "lock" ? "lock" : "logout",
  unlockWith: (params.get("unlockWith") ?? "password") as IdleUnlockWith,
});
const tracker = createIdleTracker(server.calls4(), { channel: "idle-e2e" });
window.__idle = { server, tracker, renders: 0 };

createRoot(document.getElementById("root")!).render(
  <IdleGuard
    tracker={tracker}
    appName="Security"
    who="Ada Obi (ada@example.com)"
    hideQuery
    signedOutMessage="You were signed out after 15 minutes without activity."
    onSignIn={() => window.location.assign("/bans")}
  >
    <Bans />
  </IdleGuard>,
);
