/**
 * The log line for a request that ran past `requestTimeout` names the request.
 *
 * A request timeout (`createRequestTimeoutError()`) never carries the request,
 * so it is answered without the error handlers; the log used to say
 * `method: undefined, path: undefined` for it. Each way a request can time
 * out is covered — a route that never answers, a before-read hook's hold
 * (before any `BunRequest` exists) and a before-write hook's hold — served
 * and through the socket-free `fetch()`, and a `BunWebSocket`'s own server.
 */
import type { LogEvent } from "../lib/logging";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";
import { BunRouter } from "../lib/BunRouter";
import { BunWebSocket } from "../lib/BunWebSocket";
import { createTestLogger } from "../lib/logging";

/** How long the adapters under test wait before timing a request out. */
const TIMEOUT_MS = 40;

/** The message the final error handling logs an unhandled error with. */
const UNHANDLED = "Unhandled error while handling a request";

/** An adapter whose three routes each time out a different way. */
function build(): { app: BunHttpAdapter; events: LogEvent[] } {
  const app = new BunHttpAdapter(TIMEOUT_MS);
  const { logger, events } = createTestLogger();
  app.setLogger(logger);
  app.get("/hang", () => {
    // Never answers: the pipeline parks until the timeout.
  });
  app.get("/read-held", (_req, res) => res.send("unreachable"));
  app.get("/write-held", (_req, res) => res.send("held"));
  app.addBeforeReadHook((request) =>
    new URL(request.url).pathname === "/read-held"
      ? new Promise<undefined>(() => {})
      : undefined,
  );
  app.addBeforeWriteHook((check) =>
    new URL(check.request.url).pathname === "/write-held"
      ? new Promise<undefined>(() => {})
      : undefined,
  );
  return { app, events };
}

/** `[method, path, status]` of every unhandled-error log line. */
function logged(events: LogEvent[]): unknown[][] {
  return events
    .filter((event) => event.message === UNHANDLED)
    .map((event) => [
      event.fields?.method,
      event.fields?.path,
      event.fields?.status,
    ]);
}

describe("a request timeout's log line", () => {
  let previous: string | undefined;
  beforeEach(() => {
    // The adapters stay quiet under NODE_ENV=test, as Express does.
    previous = Bun.env.NODE_ENV;
    Bun.env.NODE_ENV = "development";
  });
  afterEach(() => {
    Bun.env.NODE_ENV = previous;
  });

  it("names the method and path, through fetch()", async () => {
    const { app, events } = build();
    for (const path of ["/hang", "/read-held?q=1", "/write-held"]) {
      expect((await app.fetch(path)).status).toBe(500);
    }
    expect((await app.fetch("/hang", { method: "HEAD" })).status).toBe(500);
    expect(logged(events)).toEqual([
      ["GET", "/hang", 500],
      ["GET", "/read-held", 500],
      ["GET", "/write-held", 500],
      ["HEAD", "/hang", 500],
    ]);
  });

  it("names the method and path of a served request", async () => {
    const { app, events } = build();
    await app.listen(0);
    try {
      for (const path of ["/hang", "/read-held", "/write-held"]) {
        const response = await fetch(`${app.url}${path}`);
        expect(response.status).toBe(500);
        await response.arrayBuffer();
      }
    } finally {
      await app.close();
    }
    expect(logged(events)).toEqual([
      ["GET", "/hang", 500],
      ["GET", "/read-held", 500],
      ["GET", "/write-held", 500],
    ]);
  });

  it("still answers without the error handlers", async () => {
    const { app } = build();
    let handled = 0;
    app.setErrorHandler((_error, _req, res, _next) => {
      handled++;
      res.status(503).send("handled");
    });
    expect((await app.fetch("/hang")).status).toBe(500);
    expect(handled).toBe(0);
  });
});

describe("a request timeout on a dedicated BunWebSocket server", () => {
  it("is logged with the request's method and URL", async () => {
    const { logger, events } = createTestLogger();
    const router = new BunRouter({ logger });
    router.get("/hang", () => {
      // Never answers.
    });
    const socket = new BunWebSocket({
      newInstance: true,
      router,
      listen: { port: 0 },
      responseTimeout: TIMEOUT_MS,
    });
    try {
      const response = await fetch(`http://127.0.0.1:${socket.port}/hang?q=1`);
      expect(response.status).toBe(500);
      await response.arrayBuffer();
    } finally {
      socket.killServer(socket.getServer());
    }
    expect(
      events
        .filter((event) => event.message.startsWith("Unhandled error"))
        .map((event) => [event.fields?.method, event.fields?.url]),
    ).toEqual([["GET", "/hang?q=1"]]);
  });
});
