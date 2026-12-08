/**
 * End-to-end, the live stream across a change of topics (#963): the real
 * security UI in headless Chrome beside a real `createSecurityApi()`.
 *
 * The analytics page opens the frame's stream (`bans`, `policy`), then, as
 * its panels mount, a second one adding `overview` and `events`. The host
 * holds that second request back until a ban has been published: the frame
 * stream is gone by then and the new one is not open, so only a stream that
 * resumes from where the frame's was (`Last-Event-ID`, from its
 * `subscribed` message) receives the ban. Before the fix the new stream
 * started afresh and the ban never arrived, every time.
 *
 * Skips visibly without Chrome (`BUN_CHROME_PATH` overrides the search).
 */
import type { RouterHandler } from "@kingsleyweb/bun-common";
import type { Host } from "./harness";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { chromePath, ok, startHost, suiteName } from "./harness";
import { LIVE_PROBE } from "./liveProbe";

/** The `/live` request the host holds back, and the switch that lets it through. */
function holdPanelsStream() {
  let release!: () => void;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  const held: { lastEventId: string | null }[] = [];
  const handler: RouterHandler = async (req, _res, next) => {
    const url = new URL(req.request.url);
    if (
      url.pathname.endsWith("/live") &&
      url.searchParams.getAll("topics").some((t) => t.startsWith("events:")) &&
      held.length === 0
    ) {
      held.push({ lastEventId: req.request.headers.get("last-event-id") });
      await released;
    }
    next();
  };
  return { handler, held, release };
}

describe.skipIf(chromePath === undefined)(
  suiteName("security UI live stream across a change of topics in Chrome"),
  () => {
    let host: Host;
    const hold = holdPanelsStream();

    beforeAll(async () => {
      host = await startHost("live-topics", { beforeApi: hold.handler });
    }, 120_000);

    afterAll(async () => {
      hold.release();
      await host?.close();
    }, 30_000);

    /** Waits until `check()` holds, up to `ms`, or fails naming `what`. */
    async function until(
      what: string,
      check: () => boolean | Promise<boolean>,
      ms: number,
    ) {
      const started = Date.now();
      while (!(await check())) {
        if (Date.now() - started > ms) {
          throw new Error(
            `${what}: not within ${ms} ms (${host.api.live.hub.size} live sessions held, hub at ${host.api.live.hub.seq})`,
          );
        }
        await Bun.sleep(25);
      }
    }

    it("a ban published while the page swaps its stream still arrives: the new stream resumes where the old one was", async () => {
      await host.view().navigate(`${host.origin}/blank`);
      await host
        .view()
        .cdp("Page.addScriptToEvaluateOnNewDocument", { source: LIVE_PROBE });
      await host.open("/", '[data-testid="analytics"]');
      // The panels' stream is asked for, and held back by the host.
      await until(
        "the panels' stream is asked for",
        () => hold.held.length === 1,
        15_000,
      );
      await until(
        "the frame's stream is given back",
        () => host.api.live.hub.size === 0,
        10_000,
      );
      const seq = host.api.live.hub.seq;
      ok(
        await host.call("POST", "/bans", {
          ip: "192.0.2.71",
          reason: "live topics e2e",
        }),
        "ban",
      );
      // Published to no open stream: only the hub's ring has it.
      expect(host.api.live.hub.seq).toBeGreaterThan(seq);
      expect(host.api.live.hub.size).toBe(0);
      hold.release();
      // The hub replays the ban to the new stream...
      await until(
        "the ban arrives on the new stream",
        async () => (await host.evaluate<string>("window.__lastId")) !== "",
        10_000,
      );
      // ...because it resumed from the frame stream's cursor.
      expect(hold.held[0].lastEventId).toMatch(/^[0-9a-f]+:\d+$/);
      await host.waitFor("body", "Live");
    }, 60_000);
  },
);
