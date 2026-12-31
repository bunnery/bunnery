import type { LogEvent } from "../lib/logging";
import type { BunResponse } from "../lib/BunResponse";
import { describe, expect, it } from "bun:test";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";
import { createTestLogger } from "../lib/logging";
import { returns } from "../lib/returnValues";
import type { RouterHandler as HandlerFn } from "../lib/types/general";

/** What a route handler may return. */
type HandlerResult = ReturnType<HandlerFn>;

/**
 * A route handler's return value is ignored, as in Express, so one that
 * returns a value and never responds times out. On that timeout the router
 * logs one warning naming the route and what was returned, once per route;
 * the answer itself is unchanged.
 */

/** The hint for `METHOD path` whose handler returned `kind`, word for word. */
const hintFor = (route: string, kind: string): string =>
  `${route}: the handler returned ${kind} and sent no response before the request timed out. @bunnery/common ignores a handler's return value: respond with res.json(), res.send() or res.end(), or mark the handler with returns().`;

/** An adapter with a short request timeout, logging into `events`. */
function app(): { adapter: BunHttpAdapter; events: LogEvent[] } {
  const { logger, events } = createTestLogger();
  return { adapter: new BunHttpAdapter(50, { logger }), events };
}

/** The warnings among `events`. */
const warnings = (events: readonly LogEvent[]): string[] =>
  events
    .filter((event) => event.level === "warn")
    .map((event) => event.message);

describe("the return-value hint", () => {
  const kinds: [string, (res: BunResponse) => HandlerResult, string][] = [
    ["/object", () => ({ hello: "world" }), "an object"],
    ["/array", () => [1, 2], "an array"],
    ["/string", () => "hello", "a string"],
    ["/number", () => 42, "a number"],
    ["/boolean", () => true, "a boolean"],
    ["/null", () => null, "null"],
    ["/response", () => new Response("hi"), "a Response"],
    ["/res", (res) => res.status(201), "the response object (res)"],
    ["/async-object", () => Promise.resolve({ hello: "world" }), "an object"],
    ["/async-string", async () => "hello", "a string"],
  ];

  for (const [path, handler, kind] of kinds) {
    it(`names ${kind} returned by GET ${path}`, async () => {
      const { adapter, events } = app();
      adapter.get(path, (_req, res) => handler(res));
      const response = await adapter.fetch(path);
      expect(response.status).toBe(500);
      expect(warnings(events)).toEqual([hintFor(`GET ${path}`, kind)]);
      const hint = events.find((event) => event.level === "warn")!;
      expect(hint.fields).toEqual({ method: "GET", path });
    });
  }

  it("names the route as registered, and its method", async () => {
    const { adapter, events } = app();
    adapter.post("/users/:id", () => ({ id: 1 }));
    await adapter.fetch("/users/7", { method: "POST" });
    expect(warnings(events)).toEqual([hintFor("POST /users/:id", "an object")]);
  });

  it("logs once per route, however many requests time out", async () => {
    const { adapter, events } = app();
    adapter.get("/a", () => ({ a: 1 }));
    adapter.get("/b", () => ({ b: 1 }));
    await Promise.all([
      adapter.fetch("/a"),
      adapter.fetch("/a"),
      adapter.fetch("/b"),
    ]);
    await adapter.fetch("/a");
    expect(warnings(events).toSorted()).toEqual([
      hintFor("GET /a", "an object"),
      hintFor("GET /b", "an object"),
    ]);
  });

  it("leaves the answer as it was: the same 500 as a handler returning nothing", async () => {
    const hinted = app();
    hinted.adapter.get("/x", () => ({ hello: "world" }));
    const silent = app();
    silent.adapter.get("/x", () => {});
    const [a, b] = [
      await hinted.adapter.fetch("/x"),
      await silent.adapter.fetch("/x"),
    ];
    expect(a.status).toBe(b.status);
    expect(await a.text()).toBe(await b.text());
    expect([...a.headers.keys()]).toEqual([...b.headers.keys()]);
  });

  describe("logs nothing (negative controls)", () => {
    it("for a handler returning undefined, sync or async", async () => {
      const { adapter, events } = app();
      adapter.get("/sync", () => {});
      adapter.get("/async", async () => {});
      expect((await adapter.fetch("/sync")).status).toBe(500);
      expect((await adapter.fetch("/async")).status).toBe(500);
      expect(warnings(events)).toEqual([]);
    });

    it("for a handler that returns a value and responds", async () => {
      const { adapter, events } = app();
      adapter.get("/both", (_req, res) => {
        res.json({ ok: true });
        return { ignored: true };
      });
      expect((await adapter.fetch("/both")).status).toBe(200);
      expect(warnings(events)).toEqual([]);
    });

    it("for a promise still pending at the timeout", async () => {
      const { adapter, events } = app();
      adapter.get("/pending", () => new Promise(() => {}));
      expect((await adapter.fetch("/pending")).status).toBe(500);
      expect(warnings(events)).toEqual([]);
    });

    it("for a returns() handler: its value is sent, and one it does not send is its own warning's", async () => {
      const { adapter, events } = app();
      adapter.get(
        "/sent",
        returns(() => ({ sent: true })),
      );
      adapter.get(
        "/null",
        returns(() => null),
      );
      adapter.get(
        "/fn",
        returns(() => () => 1),
      );
      expect((await adapter.fetch("/sent")).status).toBe(200);
      expect((await adapter.fetch("/null")).status).toBe(500);
      expect((await adapter.fetch("/fn")).status).toBe(500);
      expect(warnings(events)).toEqual([
        "GET /fn: the returns() handler returned a function, which cannot be sent as a response body; nothing was sent.",
      ]);
    });

    it("for a middleware that returns a value and never calls next()", async () => {
      const { adapter, events } = app();
      adapter.use(() => ({ middleware: true }));
      adapter.get("/m", (_req, res) => res.send("unreached"));
      expect((await adapter.fetch("/m")).status).toBe(500);
      expect(warnings(events)).toEqual([]);
    });
  });
});
