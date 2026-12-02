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
import { chromePath, ok, startHost, suiteName } from "./harness";

/** The longest a left page may keep its session: "at once", with room for a busy machine. */
const RELEASED_WITHIN_MS = 2_000;

/** The longest a restored page may take to open its stream again. */
const REOPENED_WITHIN_MS = 5_000;

/**
 * Page-side, before the app's own scripts: a mark the page keeps only while
 * it is the same document (a page restored from the cache keeps it; a fresh
 * load starts over), each live request's topics and `Last-Event-ID`, and
 * the last event id the streams delivered (read from a copy of each body).
 */
const PROBE = `
window.__kept = Math.random();
window.__lives = [];
window.__lastId = "";
const send = window.fetch;
window.fetch = (input, init = {}) => {
  const url = String(input);
  if (!url.includes("/live")) return send(input, init);
  window.__lives.push({
    topics: new URL(url, location.href).searchParams.getAll("topics").join(","),
    id: new Headers(init.headers).get("last-event-id"),
  });
  return send(input, init).then((response) => {
    if (response.body === null) return response;
    const [mine, copy] = response.body.tee();
    const reader = copy.getReader();
    const decoder = new TextDecoder();
    let text = "";
    void (async () => {
      for (;;) {
        const chunk = await reader.read().catch(() => ({ done: true }));
        if (chunk.done) return;
        text += decoder.decode(chunk.value, { stream: true });
        for (const match of text.matchAll(/^id: ?(.*)$/gm)) window.__lastId = match[1];
        text = text.slice(text.lastIndexOf("\\n\\n") + 1);
      }
    })();
    return new Response(mine, { status: response.status, headers: response.headers });
  });
};
`;

/** One live request the page made. */
interface LiveRequest {
  /** Its topics, comma-joined. */
  topics: string;
  /** Its `Last-Event-ID`, or `null` without one. */
  id: string | null;
}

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
      await until(
        "the stream delivers the ban",
        async () => (await host.evaluate<string>("window.__lastId")) !== "",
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
