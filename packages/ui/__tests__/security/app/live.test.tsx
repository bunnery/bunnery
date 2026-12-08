/**
 * The live stream (ui.md §6): CP5's `/live` over server-sent events,
 * subscribed to the scope's readable topics (and the analytics panels'
 * `overview` and `events` while they are mounted, PR-U2); an event
 * refetches the screen's data, coalesced; a refusal falls back to polling,
 * said in the badge. The stream reads its own answers (#955): a 429, a 503
 * or a lost connection reconnects and goes live; a 401 or 403 ends it. A
 * hidden page gives the stream back and a restored one resumes it (#956).
 * A new topic set resumes where the last stream was, and a replay is
 * applied once (#963).
 */
import type { MockCall } from "./mockApi";
import { describe, expect, it } from "bun:test";
import { expectAbsent } from "../../harness/assert";
import { act, LOADED, page, setupDom, waitFor } from "./dom";
import { eventFixture } from "./eventsFixtures";
import { defaultRoutes, problem } from "./mockApi";
import { renderApp } from "./renderApp";

setupDom();

/** An open SSE response and the function writing events to it. */
function eventStream() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start: (c) => {
      controller = c;
    },
  });
  const encoder = new TextEncoder();
  return {
    response: new Response(body, {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    }),
    send: (event: string, data: unknown, id?: string) =>
      controller.enqueue(
        encoder.encode(
          `${id === undefined ? "" : `id: ${id}\n`}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`,
        ),
      ),
    end: () => controller.close(),
  };
}

/**
 * The topics a `/live` call asked for, in either of @bunnery/client's array forms
 * (`topics=a&topics=b`, or `topics[0]=a` for one element).
 */
function topicsOf(call: MockCall | undefined): string[] {
  if (call === undefined) return [];
  return [...call.query.entries()]
    .filter(([key]) => key === "topics" || /^topics\[\d+\]$/.test(key))
    .map(([, value]) => value);
}

/** How long a reconnect may take: the first retry waits up to 1 s (`initialMs`, jittered, or a 1 s `Retry-After`). */
const RECONNECTED = { timeout: 4_000 } as const;

/** The `GET /bans` calls so far. */
function banReads(calls: readonly MockCall[]): number {
  return calls.filter((call) => call.path === "/bans").length;
}

describe("the live stream", () => {
  it("subscribes to the scope's readable topics, goes live, and an event refetches the screen once", async () => {
    // The analytics panels add their topics as they mount: a new stream each time.
    let stream = eventStream();
    const { api } = renderApp({
      live: true,
      path: "/?scope=group:payments",
      routes: {
        "GET /live": () => {
          stream = eventStream();
          return stream.response;
        },
      },
    });
    await page().findByTestId("panel-offenders", {}, LOADED);
    await waitFor(
      () =>
        expect(
          topicsOf(api.calls.filter((call) => call.path === "/live").at(-1)),
        ).toEqual([
          "bans:group:payments",
          "policy:group:payments",
          "overview:group:payments",
          "events:group:payments",
        ]),
      LOADED,
    );
    await page().findByText("Live", {}, LOADED);
    await waitFor(() => expect(banReads(api.calls)).toBeGreaterThan(0), LOADED);
    const before = banReads(api.calls);
    stream.send("ban", { id: "b9" }, "e1:1");
    stream.send("ban.changed", { event: "ban.changed" }, "e1:2");
    await waitFor(() => expect(banReads(api.calls)).toBe(before + 1), LOADED);
    // Coalesced: the two events made one refetch.
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(banReads(api.calls)).toBe(before + 1);
    // `/meta` is never refetched by an event.
    expect(api.calls.filter((call) => call.path === "/meta").length).toBe(1);
    stream.end();
  });

  it("a topic the operator may not read is not asked for", async () => {
    const stream = eventStream();
    const { api } = renderApp({
      live: true,
      routes: {
        ...defaultRoutes({ permissions: { global: { "policy:read": true } } }),
        "GET /live": () => stream.response,
      },
    });
    await page().findByText("Live", {}, LOADED);
    expect(topicsOf(api.calls.find((call) => call.path === "/live"))).toEqual([
      "policy:global",
    ]);
    stream.end();
  });

  it("a refusal falls back to polling, and says so", async () => {
    renderApp({
      live: true,
      routes: { "GET /live": problem(403, "forbidden") },
    });
    await page().findByTestId("analytics", {}, LOADED);
    const badge = await page().findByText("Polling 15s", {}, LOADED);
    await waitFor(
      () =>
        expect(badge.closest("[title]")?.getAttribute("title") ?? "").toContain(
          "refused",
        ),
      LOADED,
    );
  });
});

describe("the live stream reads its own answers (#955)", () => {
  /**
   * Renders the analytics screen with the stream for its full topic set (the
   * panels' `events` and `overview` included, the last stream it opens)
   * answered by `first` once, then by an open stream; waits for that stream
   * to go live and for an event to refetch the bans. Returns the time
   * between the refused request and the retry, in ms.
   */
  async function reconnectsAfter(
    first: () => Response | never,
  ): Promise<number> {
    let stream = eventStream();
    let full = 0;
    const at: number[] = [];
    const { api } = renderApp({
      live: true,
      routes: {
        "GET /live": (call) => {
          if (topicsOf(call).some((topic) => topic.startsWith("events:"))) {
            full += 1;
            at.push(performance.now());
            if (full === 1) return first();
          }
          stream = eventStream();
          return stream.response;
        },
      },
    });
    await page().findByTestId("analytics", {}, LOADED);
    await waitFor(() => expect(full).toBe(2), RECONNECTED);
    await page().findByText("Live", {}, LOADED);
    await waitFor(() => expect(banReads(api.calls)).toBeGreaterThan(0), LOADED);
    const before = banReads(api.calls);
    stream.send("ban", { id: "b1" }, "e1:1");
    await waitFor(() => expect(banReads(api.calls)).toBe(before + 1), LOADED);
    stream.end();
    return at[1] - at[0];
  }

  it("a 429 waits for its Retry-After, reconnects and receives an event", async () => {
    const waited = await reconnectsAfter(
      () =>
        new Response(JSON.stringify({ status: 429, code: "rate_limited" }), {
          status: 429,
          headers: {
            "content-type": "application/problem+json",
            "retry-after": "1",
          },
        }),
    );
    // Its 1 s, not the backoff's jittered 0.5 to 1 s.
    expect(waited).toBeGreaterThanOrEqual(950);
  });

  it("a 503 reconnects with backoff and receives an event", async () => {
    await reconnectsAfter(
      () =>
        new Response(JSON.stringify({ status: 503, code: "unavailable" }), {
          status: 503,
          headers: { "content-type": "application/problem+json" },
        }),
    );
  });

  it("a network failure reconnects and receives an event", async () => {
    await reconnectsAfter(() => {
      throw new TypeError("Failed to fetch");
    });
  });

  it("a stream the API ends (the sign-in was renewed) reconnects from where it subscribed, with no event seen", async () => {
    const opened: ReturnType<typeof eventStream>[] = [];
    const { api } = renderApp({
      live: true,
      path: "/bans",
      routes: {
        "GET /live": () => {
          const stream = eventStream();
          opened.push(stream);
          return stream.response;
        },
      },
    });
    await page().findByText("Live", {}, LOADED);
    opened
      .at(-1)!
      .send("subscribed", { topics: [], epoch: "e1", seq: 7 }, "e1:7");
    await Bun.sleep(50);
    const before = opened.length;
    opened.at(-1)!.end();
    await waitFor(() => expect(opened.length).toBe(before + 1), RECONNECTED);
    expect(
      api.calls
        .filter((call) => call.path === "/live")
        .at(-1)!
        .headers.get("last-event-id"),
    ).toBe("e1:7");
    await page().findByText("Live", {}, RECONNECTED);
    expectAbsent(page().queryByTestId("bootstrap-error"), "a sign-in page");
    opened.at(-1)!.end();
  });

  for (const status of [401, 403]) {
    it(`a ${status} still ends it: no second request, and the badge says refused`, async () => {
      const { api } = renderApp({
        live: true,
        routes: { "GET /live": problem(status, "refused") },
      });
      await page().findByTestId("analytics", {}, LOADED);
      const badge = await page().findByText("Polling 15s", {}, LOADED);
      await waitFor(
        () =>
          expect(
            badge.closest("[title]")?.getAttribute("title") ?? "",
          ).toContain("refused"),
        LOADED,
      );
      // One request per topic set the panels asked for, never a retry of one.
      const sets = new Set(
        api.calls
          .filter((call) => call.path === "/live")
          .map((call) => topicsOf(call).join(",")),
      );
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      const lives = api.calls.filter((call) => call.path === "/live");
      expect(lives.length).toBe(sets.size);
    });
  }
});

/** Every `/live` stream opened, with the call that opened it. */
function streams() {
  const opened: (ReturnType<typeof eventStream> & { call: MockCall })[] = [];
  return {
    opened,
    route: (call: MockCall) => {
      const stream = eventStream();
      opened.push({ ...stream, call });
      return stream.response;
    },
    /** The stream asking for `topic`, opened last. */
    asking: (topic: string) =>
      opened.findLast((stream) => topicsOf(stream.call).includes(topic)),
  };
}

/** Goes to `path` under the UI, as a link does. */
async function go(path: string): Promise<void> {
  await act(async () => {
    window.history.pushState(null, "", `/security${path}`);
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
}

/** The hub's `subscribed` message for `topics` at `seq`. */
function subscribed(topics: string[], seq: number) {
  return { topics, refused: [], epoch: "e1", seq };
}

const FRAME = ["bans:global", "policy:global"];

describe("a new topic set resumes where the last stream was (#963)", () => {
  it("from the last stream's subscribed message, when it saw no event", async () => {
    const live = streams();
    const { api } = renderApp({
      live: true,
      path: "/bans?scope=global",
      routes: { "GET /live": live.route },
    });
    await page().findByText("Live", {}, LOADED);
    const first = live.asking("bans:global")!;
    expect(first.call.headers.get("last-event-id")).toBe(null);
    first.send("subscribed", subscribed(FRAME, 5));
    await new Promise((resolve) => setTimeout(resolve, 50));
    await go("/events?scope=global");
    await waitFor(
      () => expect(live.asking("events:global")).toBeDefined(),
      LOADED,
    );
    expect(
      live.asking("events:global")!.call.headers.get("last-event-id"),
    ).toBe("e1:5");
    expect(api.calls.filter((call) => call.path === "/live").length).toBe(
      live.opened.length,
    );
  });

  it("from the last event it saw; the replayed event is not applied again, and one from before a new topic was asked for is not counted", async () => {
    const live = streams();
    const { api } = renderApp({
      live: true,
      path: "/bans?scope=global",
      routes: {
        "GET /live": live.route,
        "GET /analytics/events": { body: { items: [] } },
      },
    });
    await page().findByText("Live", {}, LOADED);
    const first = live.asking("bans:global")!;
    first.send("subscribed", subscribed(FRAME, 5));
    await waitFor(() => expect(banReads(api.calls)).toBeGreaterThan(0), LOADED);
    const before = banReads(api.calls);
    const ban = {
      topic: "bans:global",
      epoch: "e1",
      seq: 7,
      ban: { id: "b1" },
    };
    first.send("ban", ban, "e1:7");
    await waitFor(() => expect(banReads(api.calls)).toBe(before + 1), LOADED);

    await go("/events?scope=global");
    await waitFor(
      () => expect(live.asking("events:global")).toBeDefined(),
      LOADED,
    );
    const second = live.asking("events:global")!;
    expect(second.call.headers.get("last-event-id")).toBe("e1:7");
    await page().findByText("Live", {}, LOADED);
    // What the hub replays after e1:7: an event on the topic the events list
    // just asked for, from before it asked (its first read has it).
    second.send(
      "event",
      {
        topic: "events:global",
        epoch: "e1",
        seq: 8,
        event: eventFixture({ id: "ev-before" }),
      },
      "e1:8",
    );
    second.send("subscribed", subscribed([...FRAME, "events:global"], 9));
    // A replay of the ban already applied (a reconnection resumes from an
    // earlier id than the screens have seen): not applied again.
    second.send("ban", ban, "e1:7");
    // Then a live event: counted.
    second.send(
      "event",
      {
        topic: "events:global",
        epoch: "e1",
        seq: 10,
        event: eventFixture({ id: "ev-live" }),
      },
      "e1:10",
    );
    const chip = await page().findByTestId("events-new", {}, LOADED);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(chip.textContent).toBe("1 new — show");
    // Back on the bans: the next stream resumes after the live event.
    await go("/bans?scope=global");
    await page().findByText("Live", {}, LOADED);
    const third = live.opened.at(-1)!;
    expect(third.call.headers.get("last-event-id")).toBe("e1:10");
  });

  it("restored from the back/forward cache: resumes from subscribed, applies a replay once, and a gap refetches", async () => {
    const live = streams();
    const { api } = renderApp({
      live: true,
      path: "/bans?scope=global",
      routes: { "GET /live": live.route },
    });
    await page().findByText("Live", {}, LOADED);
    const first = live.asking("bans:global")!;
    first.send("subscribed", subscribed(FRAME, 5));
    await waitFor(() => expect(banReads(api.calls)).toBeGreaterThan(0), LOADED);
    const ban = (seq: number) => ({
      topic: "bans:global",
      epoch: "e1",
      seq,
      ban: { id: `b${seq}` },
    });
    first.send("ban", ban(7), "e1:7");
    await waitFor(() => expect(banReads(api.calls)).toBe(2), LOADED);
    // Hidden and restored: the restored stream resumes after e1:7.
    await act(async () => {
      window.dispatchEvent(pageTransition("pagehide", true));
      window.dispatchEvent(pageTransition("pageshow", true));
    });
    await waitFor(() => expect(live.opened.length).toBe(2), LOADED);
    const restored = live.opened[1];
    expect(restored.call.headers.get("last-event-id")).toBe("e1:7");
    await page().findByText("Live", {}, LOADED);
    await new Promise((resolve) => setTimeout(resolve, 400));
    const settled = banReads(api.calls);
    // The same ban again (a hub resuming from an earlier point): not applied.
    restored.send("ban", ban(7), "e1:7");
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(banReads(api.calls)).toBe(settled);
    restored.send("ban", ban(8), "e1:8");
    await waitFor(() => expect(banReads(api.calls)).toBe(settled + 1), LOADED);
    // The hub no longer holds the resume point: a gap, and the screen reads again.
    restored.send("gap", { reason: "resume", epoch: "e1", seq: 40 });
    await waitFor(() => expect(banReads(api.calls)).toBe(settled + 2), LOADED);
  });

  it("restored with no event seen: resumes from where the stream subscribed", async () => {
    const live = streams();
    renderApp({
      live: true,
      path: "/bans?scope=global",
      routes: { "GET /live": live.route },
    });
    await page().findByText("Live", {}, LOADED);
    live.asking("bans:global")!.send("subscribed", subscribed(FRAME, 5));
    await new Promise((resolve) => setTimeout(resolve, 50));
    await act(async () => {
      window.dispatchEvent(pageTransition("pagehide", true));
      window.dispatchEvent(pageTransition("pageshow", true));
    });
    await waitFor(() => expect(live.opened.length).toBe(2), LOADED);
    expect(live.opened[1].call.headers.get("last-event-id")).toBe("e1:5");
  });
});

/** A `pagehide` or `pageshow` event, `persisted` as given. */
function pageTransition(
  type: "pagehide" | "pageshow",
  persisted: boolean,
): Event {
  const event = new Event(type);
  Object.defineProperty(event, "persisted", { value: persisted });
  return event;
}
