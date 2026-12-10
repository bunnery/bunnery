/**
 * End-to-end, the live stream and the back/forward cache (#956): the real
 * security UI in headless Chrome (`Bun.WebView`) beside a real
 * `createSecurityApi()`.
 *
 * - A page the operator leaves gives its live session back at once, where
 *   Chrome keeps the left page (and its stream) in the back/forward cache:
 *   measured 25 s and more before the fix, against an operator's limit of 5.
 * - The page restored from that cache (`history.back()`) opens the stream
 *   again, for the same topics, resuming after the last event it saw
 *   (`Last-Event-ID`).
 *
 * Skips visibly without Chrome (`BUN_CHROME_PATH` overrides the search).
 */
import type { Host } from "./harness";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { LiveRequest } from "./liveProbe";
import { chromePath, ok, startHost, suiteName } from "./harness";
import { LIVE_PROBE as PROBE } from "./liveProbe";

/** The longest a left page may keep its session: "at once", with room for a busy machine. */
const RELEASED_WITHIN_MS = 2_000;

/** The longest a restored page may take to open its stream again. */
const REOPENED_WITHIN_MS = 5_000;

describe.skipIf(chromePath === undefined)(
  suiteName("security UI live stream across the back/forward cache in Chrome"),
  () => {
    let host: Host;

    beforeAll(async () => {
      host = await startHost("back-forward");
    }, 120_000);

    afterAll(async () => {
      await host?.close();
    }, 30_000);

    /** The live sessions the API holds. */
    const sessions = () => host.api.live.hub.size;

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
            `${what}: not within ${ms} ms (${sessions()} live sessions held)`,
          );
        }
        await Bun.sleep(25);
      }
    }

    /** The page's live requests so far; `[]` while it is navigating. */
    const lives = () =>
      host
        .evaluate<LiveRequest[]>("window.__lives ?? []")
        .catch((): LiveRequest[] => []);

    it("a left page gives its live session back at once; restored, it reopens the stream after the last event it saw", async () => {
      await host.view().navigate(`${host.origin}/blank`);
      await host
        .view()
        .cdp("Page.addScriptToEvaluateOnNewDocument", { source: PROBE });
      await host.open("/", '[data-testid="analytics"]');
      // Settled: the analytics panels' topics added (their stream is the
      // last one), and the earlier one given back.
      await until(
        "the panels' stream opens",
        async () => (await lives()).some((r) => r.topics.includes("events:")),
        10_000,
      );
      await until("one stream held", () => sessions() === 1, 10_000);
      await host.waitFor("body", "Live");
      // An event with an id on the stream: a ban.
      ok(
        await host.call("POST", "/bans", {
          ip: "192.0.2.61",
          reason: "back/forward cache e2e",
        }),
        "ban",
      );
      // Delivered: the page has the id of the last message the ban published
      // (the hub's sequence once the POST answers). Any id is not enough:
      // the stream's `subscribed` frame carries one too, so the page can
      // read as caught up before the ban reaches it, and the restored page
      // then rightly resumes from a later id than the one read here.
      const { epoch, seq } = host.api.live.hub;
      const banned = `${epoch}:${seq}`;
      await until(
        "the stream delivers the ban",
        async () => (await host.evaluate<string>("window.__lastId")) === banned,
        10_000,
      );
      const seen = await host.evaluate<string>("window.__lastId");
      const kept = await host.evaluate<number>("window.__kept");
      const before = (await lives()).length;
      const topics = (await lives()).at(-1)!.topics;

      // Left: the session is given back at once, not when Chrome evicts the page.
      await host.view().navigate(`${host.origin}/blank`);
      await until(
        "the left page's session is given back",
        () => sessions() === 0,
        RELEASED_WITHIN_MS,
      );

      // Back (the page's own history.back(), after this evaluation returns):
      // the same document, restored from the cache, opens the stream again.
      await host.evaluate("void setTimeout(() => history.back(), 0)");
      await until(
        "the page comes back from the back/forward cache",
        () =>
          host
            .evaluate<boolean>(
              `window.__kept === ${kept} && !!document.querySelector('[data-testid="analytics"]')`,
            )
            .catch(() => false),
        10_000,
      );
      await until(
        "the restored page's stream reopens",
        () => sessions() === 1,
        REOPENED_WITHIN_MS,
      );
      // One request since: the same topics, resuming where the stream was.
      const after = (await lives()).slice(before);
      expect(after.map((request) => request.topics)).toEqual([topics]);
      expect(after[0].id).toBe(seen);
      await host.waitFor("body", "Live");
    }, 60_000);
  },
);
