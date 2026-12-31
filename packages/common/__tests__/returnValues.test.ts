import type { BunRequest } from "../lib/BunRequest";
import type { BunResponse } from "../lib/BunResponse";
import type { LogEvent } from "../lib/logging";
import type {
  RouterHandler as HandlerFn,
  NextFunction,
  RouterErrorMiddlewareHandler,
} from "../lib/types/general";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";
import { createTestLogger } from "../lib/logging";
import { Reply, reply } from "../lib/reply";
import { returns } from "../lib/returnValues";

/** What a route handler may return. */
type HandlerResult = ReturnType<HandlerFn>;

/**
 * `returns(handler)` sends what a route handler returns (a promise's value,
 * once it settles) when the handler sent nothing itself.
 *
 * Every conversion is checked served and through the socket-free `fetch()`,
 * on GET and on HEAD, and each has a negative control: the same handler
 * without `returns()` sends nothing, so its request times out with the
 * adapter's `500`, as every route did before.
 */

const TEXT = "text/plain;charset=utf-8";
const JSON_TYPE = "application/json;charset=utf-8";
const BYTES = "application/octet-stream";
/** The adapters' request timeout here, in milliseconds. */
const TIMEOUT = 150;

/** What a request got: its status, `Content-Type`, and GET body. */
interface Answer {
  status: number;
  type: string | null;
  body: string;
}

/** One conversion: the handler, and what it must send. */
interface Case {
  handler: (req: BunRequest, res: BunResponse) => HandlerResult;
  sends: Answer;
  /** Compare the type only when served (a passed-through `Response`). */
  servedTypeOnly?: boolean;
}

const encoder = new TextEncoder();

/** What a timed-out request answers: the adapter's final handling. */
let timedOut: Answer;

const CASES: Record<string, Case> = {
  object: {
    handler: () => ({ hello: "world" }),
    sends: { status: 200, type: JSON_TYPE, body: '{"hello":"world"}' },
  },
  array: {
    handler: () => [1, 2],
    sends: { status: 200, type: JSON_TYPE, body: "[1,2]" },
  },
  "a class instance with toJSON": {
    handler: () => new Date("2026-12-09T00:00:00.000Z"),
    sends: { status: 200, type: JSON_TYPE, body: '"2026-12-09T00:00:00.000Z"' },
  },
  string: {
    handler: () => "hello",
    sends: { status: 200, type: TEXT, body: "hello" },
  },
  "string after a type was set": {
    handler: (_req, res) => {
      res.type("text/csv");
      return "a,b";
    },
    // Express's `type()` adds the charset of a `text/*` type.
    sends: { status: 200, type: "text/csv; charset=utf-8", body: "a,b" },
  },
  number: {
    handler: () => 42,
    sends: { status: 200, type: JSON_TYPE, body: "42" },
  },
  boolean: {
    handler: () => false,
    sends: { status: 200, type: JSON_TYPE, body: "false" },
  },
  Response: {
    handler: () =>
      new Response("raw", { status: 202, headers: { "x-from": "response" } }),
    sends: { status: 202, type: TEXT, body: "raw" },
    servedTypeOnly: true,
  },
  bytes: {
    handler: () => encoder.encode("bytes"),
    sends: { status: 200, type: BYTES, body: "bytes" },
  },
  Blob: {
    handler: () => new Blob(["blob"], { type: "text/x-blob" }),
    sends: { status: 200, type: "text/x-blob", body: "blob" },
  },
  ReadableStream: {
    handler: () =>
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode("stream"));
          controller.close();
        },
      }),
    sends: { status: 200, type: null, body: "stream" },
  },
  "the status the handler set": {
    handler: (_req, res) => {
      res.status(201);
      return { created: true };
    },
    sends: { status: 201, type: JSON_TYPE, body: '{"created":true}' },
  },
  "an async object": {
    handler: async () => {
      await Bun.sleep(1);
      return { later: true };
    },
    sends: { status: 200, type: JSON_TYPE, body: '{"later":true}' },
  },
  "an async string": {
    handler: async () => "later",
    sends: { status: 200, type: TEXT, body: "later" },
  },
  "reply() with an object": {
    handler: () => reply(404, { code: "NOT_FOUND" }),
    sends: { status: 404, type: JSON_TYPE, body: '{"code":"NOT_FOUND"}' },
  },
  "reply() with a string": {
    handler: () => reply(202, "accepted"),
    sends: { status: 202, type: TEXT, body: "accepted" },
  },
  "reply() with bytes": {
    handler: () => reply(206, encoder.encode("part")),
    sends: { status: 206, type: BYTES, body: "part" },
  },
  "reply() with no body": {
    handler: () => reply(204),
    sends: { status: 204, type: null, body: "" },
  },
  "reply() with a null body": {
    handler: () => reply(410, null),
    sends: { status: 410, type: null, body: "" },
  },
  "reply()'s status over the one the handler set": {
    handler: (_req, res) => {
      res.status(201);
      return reply(404, { code: "NOT_FOUND" });
    },
    sends: { status: 404, type: JSON_TYPE, body: '{"code":"NOT_FOUND"}' },
  },
  "an async reply()": {
    handler: async () => {
      await Bun.sleep(1);
      return reply(201, { created: true });
    },
    sends: { status: 201, type: JSON_TYPE, body: '{"created":true}' },
  },
};

/** The route of case `name`, marked or not. */
const pathOf = (name: string, marked: boolean) =>
  `/${marked ? "marked" : "plain"}-${Object.keys(CASES).indexOf(name)}`;

let app: BunHttpAdapter;
let port: number;

beforeAll(async () => {
  app = new BunHttpAdapter(TIMEOUT, { logger: createTestLogger().logger });
  for (const [name, { handler }] of Object.entries(CASES)) {
    app.get(
      pathOf(name, true),
      returns((req, res) => handler(req, res)),
    );
    app.get(pathOf(name, false), (req, res) => handler(req, res));
  }
  app.get("/never", () => {});
  port = Number((await app.listen(0)).port);
  timedOut = await read(await app.fetch("/never"));
});

afterAll(async () => {
  await app.close();
});

/** A response's status, type and body. */
async function read(response: Response): Promise<Answer> {
  return {
    status: response.status,
    type: response.headers.get("content-type"),
    body: await response.text(),
  };
}

/** `path`'s answer to `method`, served and through `fetch()`. */
async function answers(path: string, method: "GET" | "HEAD") {
  return {
    served: await read(
      await fetch(`http://127.0.0.1:${port}${path}`, { method }),
    ),
    fetch: await read(await app.fetch(path, { method })),
  };
}

/**
 * Bun before 1.5.0, which the packages still support: a served HEAD of a
 * returned `Response` built from a string has a type of Bun's choosing.
 */
const HEAD_LOSES_STRING_TYPE = Bun.semver.satisfies(Bun.version, "<1.5.0");

describe("returns(): each value is sent", () => {
  for (const [name, { sends, servedTypeOnly }] of Object.entries(CASES)) {
    it(`${name}: ${sends.status} ${sends.type ?? "(no type)"}`, async () => {
      const get = await answers(pathOf(name, true), "GET");
      const head = await answers(pathOf(name, true), "HEAD");
      expect(get.served).toEqual(sends);
      if (name === "Response" && HEAD_LOSES_STRING_TYPE) {
        // Bun before 1.5.0 writes no type for a served HEAD of a Response
        // built from a string (oven-sh/bun#46337), and the type is not in
        // the Response's headers to copy (docs/bun-bugs/
        // response-headers-miss-body-content-type.md): only reading the body
        // would tell. The status and the empty body still hold.
        expect({ ...head.served, type: sends.type }).toEqual({
          ...sends,
          body: "",
        });
      } else {
        expect(head.served).toEqual({ ...sends, body: "" });
      }
      if (servedTypeOnly) {
        expect({ ...get.fetch, type: sends.type }).toEqual(sends);
      } else {
        expect(get.fetch).toEqual(sends);
        expect(head.fetch).toEqual({ ...sends, body: "" });
      }
    });

    it(`${name}, without returns() (negative control): nothing is sent, and the request times out`, async () => {
      const get = await answers(pathOf(name, false), "GET");
      expect(get).toEqual({ served: timedOut, fetch: timedOut });
      expect(timedOut.status).toBe(500);
    });
  }
});

/** An adapter with a short timeout, logging into `events`. */
function adapter(): { app: BunHttpAdapter; events: LogEvent[] } {
  const { logger, events } = createTestLogger();
  return { app: new BunHttpAdapter(TIMEOUT, { logger }), events };
}

/** The warnings among `events`. */
const warnings = (events: readonly LogEvent[]) =>
  events
    .filter((event) => event.level === "warn")
    .map((event) => event.message);

/** A JSON error handler, so a handled error is told from a timeout. */
const errorHandler = ((err: unknown, _req, res, _next) => {
  res
    .status(500)
    .json({ handled: err instanceof Error ? err.message : String(err) });
}) satisfies RouterErrorMiddlewareHandler;

describe("returns(): what is not sent", () => {
  for (const [name, value] of [
    ["undefined", undefined],
    ["null", null],
  ] as const) {
    it(`${name} sends nothing: the request waits, then times out`, async () => {
      const { app, events } = adapter();
      app.get(
        "/x",
        returns(() => value),
      );
      app.get(
        "/async",
        returns(async () => value),
      );
      expect((await app.fetch("/x")).status).toBe(500);
      expect((await app.fetch("/async")).status).toBe(500);
      expect(warnings(events)).toEqual([]);
    });
  }

  it("the response object itself sends nothing (`return res.status(201)`)", async () => {
    const { app, events } = adapter();
    app.get(
      "/x",
      returns((_req, res) => res.status(201)),
    );
    expect((await app.fetch("/x")).status).toBe(500);
    expect(warnings(events)).toEqual([]);
  });

  it("a function, symbol or bigint is not sent, and warns once per route", async () => {
    const { app, events } = adapter();
    app.get(
      "/fn",
      returns(() => () => 1),
    );
    app.get(
      "/sym",
      // @ts-expect-error -- the router cannot send it; the run time is checked here
      returns(() => Symbol("s")),
    );
    app.get(
      "/big",
      // @ts-expect-error -- the router cannot send it; the run time is checked here
      returns(() => 1n),
    );
    for (const path of ["/fn", "/fn", "/sym", "/big"]) {
      expect((await app.fetch(path)).status).toBe(500);
    }
    expect(warnings(events)).toEqual([
      "GET /fn: the returns() handler returned a function, which cannot be sent as a response body; nothing was sent.",
      "GET /sym: the returns() handler returned a symbol, which cannot be sent as a response body; nothing was sent.",
      "GET /big: the returns() handler returned a bigint, which cannot be sent as a response body; nothing was sent.",
    ]);
  });
});

describe("returns(): errors", () => {
  it("a returned Error goes to the error handlers, sync or async", async () => {
    const { app } = adapter();
    app.get(
      "/sync",
      returns(() => new Error("returned")),
    );
    app.get(
      "/async",
      returns(async () => new TypeError("resolved")),
    );
    app.use(errorHandler);
    expect(await (await app.fetch("/sync")).json()).toEqual({
      handled: "returned",
    });
    expect(await (await app.fetch("/async")).json()).toEqual({
      handled: "resolved",
    });
  });

  it("without returns(), a returned Error is not handled (negative control)", async () => {
    const { app } = adapter();
    app.get("/sync", () => new Error("returned"));
    app.use(errorHandler);
    // The request times out instead: the adapter's own 500, not the handler's.
    expect(await read(await app.fetch("/sync"))).toEqual(timedOut);
  });

  it("a value JSON cannot encode goes to the error handlers", async () => {
    const { app } = adapter();
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    app.get(
      "/x",
      returns(() => circular),
    );
    app.use(errorHandler);
    const response = await app.fetch("/x");
    expect(response.status).toBe(500);
    expect(((await response.json()) as { handled: string }).handled).toMatch(
      /cyclic|circular/,
    );
  });

  it("a marked error handler may return its answer", async () => {
    const { app } = adapter();
    app.get("/x", () => {
      throw new Error("thrown");
    });
    app.use(
      returns(((err: unknown, _req, res, _next) => {
        res.status(418);
        return { caught: (err as Error).message };
      }) satisfies RouterErrorMiddlewareHandler),
    );
    const response = await app.fetch("/x");
    expect(response.status).toBe(418);
    expect(await response.json()).toEqual({ caught: "thrown" });
  });
});

describe("returns(): with the rest of the pipeline", () => {
  it("a value returned after responding is ignored, and warns once per route", async () => {
    const { app, events } = adapter();
    app.get(
      "/sync",
      returns((_req, res) => {
        res.json({ sent: "sync" });
        return { ignored: true };
      }),
    );
    app.get(
      "/async-before",
      returns(async (_req, res) => {
        res.json({ sent: "async-before" });
        return "ignored";
      }),
    );
    app.get(
      "/async-after",
      returns(async (_req, res) => {
        await Bun.sleep(1);
        res.json({ sent: "async-after" });
        return 1;
      }),
    );
    for (const path of ["/sync", "/sync", "/async-before", "/async-after"]) {
      expect(await (await app.fetch(path)).json()).toEqual({
        sent: path.slice(1),
      });
    }
    await Bun.sleep(5);
    expect(warnings(events).toSorted()).toEqual([
      "GET /async-after: the returns() handler returned a number after it had already responded; the value was ignored.",
      "GET /async-before: the returns() handler returned a string after it had already responded; the value was ignored.",
      "GET /sync: the returns() handler returned an object after it had already responded; the value was ignored.",
    ]);
  });

  it("null returned after responding, or a value resolved after the request timed out, does not warn", async () => {
    const { app, events } = adapter();
    app.get(
      "/null",
      returns((_req, res) => {
        res.json({ sent: true });
        return null;
      }),
    );
    app.get(
      "/slow",
      returns(async () => {
        await Bun.sleep(TIMEOUT * 2);
        return { late: true };
      }),
    );
    expect((await app.fetch("/null")).status).toBe(200);
    expect((await app.fetch("/slow")).status).toBe(500);
    await Bun.sleep(TIMEOUT * 2);
    expect(warnings(events)).toEqual([]);
  });

  it("without returns(), a value returned after responding does not warn (negative control)", async () => {
    const { app, events } = adapter();
    app.get("/sync", (_req, res) => {
      res.json({ sent: true });
      return { ignored: true };
    });
    expect((await app.fetch("/sync")).status).toBe(200);
    expect(warnings(events)).toEqual([]);
  });

  it("`return res.json(…)` neither double-sends nor warns", async () => {
    const { app, events } = adapter();
    app.get(
      "/x",
      returns((_req, res) => res.json({ once: true })),
    );
    expect(await (await app.fetch("/x")).json()).toEqual({ once: true });
    expect(warnings(events)).toEqual([]);
  });

  it("after next(), the value is dropped silently and the next layer answers", async () => {
    const { app, events } = adapter();
    app.get(
      "/x",
      returns((_req, _res, next: NextFunction) => {
        next();
        return { dropped: true };
      }),
      (_req, res) => res.send("next"),
    );
    app.get(
      "/return-next",
      returns((_req, _res, next: NextFunction) => next()),
      (_req, res) => res.send("next"),
    );
    app.get(
      "/late-next",
      returns(async (_req, _res, next: NextFunction) => {
        await Bun.sleep(1);
        next();
        return "dropped";
      }),
      (_req, res) => res.send("next"),
    );
    for (const path of ["/x", "/return-next", "/late-next"]) {
      expect(await (await app.fetch(path)).text()).toBe("next");
    }
    await Bun.sleep(5);
    expect(warnings(events)).toEqual([]);
  });

  it("an open stream is left to finish; the value is not sent", async () => {
    const { app, events } = adapter();
    app.get(
      "/x",
      returns((_req, res) => {
        res.write("streamed");
        setTimeout(() => void res.end(), 5);
        return { ignored: true };
      }),
    );
    expect(await (await app.fetch("/x")).text()).toBe("streamed");
    expect(warnings(events)).toEqual([]);
  });

  it("middleware registered with use() is never converted", async () => {
    const { app } = adapter();
    app.use(returns(() => ({ middleware: true })));
    app.get("/x", (_req, res) => res.send("route"));
    const response = await app.fetch("/x");
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("middleware");
  });

  it("returns() gives back the handler itself, so one function marks every route it serves", async () => {
    const { app } = adapter();
    const handler = () => ({ shared: true });
    expect(returns(handler)).toBe(handler);
    app.get("/a", handler);
    app.get("/b", handler);
    expect(await (await app.fetch("/a")).json()).toEqual({ shared: true });
    expect(await (await app.fetch("/b")).json()).toEqual({ shared: true });
  });

  it("keeps a handler's parameter count, so an error handler stays one", () => {
    const handler = (
      _err: unknown,
      _req: BunRequest,
      _res: BunResponse,
      _next: NextFunction,
    ) => {};
    expect(returns(handler).length).toBe(4);
  });
});

describe("reply()", () => {
  it("checks its status when called: an integer from 100 to 599", () => {
    for (const status of [99, 600, 200.5, Number.NaN, -1]) {
      expect(() => reply(status)).toThrow(
        new RangeError(
          `reply(): the status must be an integer from 100 to 599, got ${String(status)}`,
        ),
      );
    }
    expect(reply(100).status).toBe(100);
    expect(reply(599).status).toBe(599);
  });

  it("is a frozen Reply holding its status and body", () => {
    const answer = reply(404, { code: "NOT_FOUND" });
    expect(answer).toBeInstanceOf(Reply);
    expect(Object.isFrozen(answer)).toBe(true);
    expect(answer.status).toBe(404);
    expect(answer.body).toEqual({ code: "NOT_FOUND" });
    expect(reply(204).body).toBeUndefined();
  });

  it("a plain { status, body } object is not a reply: it is sent as JSON, with status 200 (negative control)", async () => {
    const { app } = adapter();
    app.get(
      "/x",
      returns(() => ({ status: 404, body: "no" })),
    );
    const response = await app.fetch("/x");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 404, body: "no" });
  });

  it("keeps the headers and cookies set on the response", async () => {
    const { app } = adapter();
    app.get(
      "/x",
      returns((_req, res) => {
        res.set("x-kept", "yes");
        res.cookie("kept", "1");
        return reply(404, { code: "NOT_FOUND" });
      }),
    );
    const response = await app.fetch("/x");
    expect(response.status).toBe(404);
    expect(response.headers.get("x-kept")).toBe("yes");
    expect(response.headers.get("set-cookie")).toContain("kept=1");
  });

  it("sends its status with no body for undefined, where a plain undefined waits", async () => {
    const { app } = adapter();
    app.get(
      "/reply",
      returns(() => reply(204)),
    );
    app.get(
      "/plain",
      returns(() => undefined),
    );
    expect((await app.fetch("/reply")).status).toBe(204);
    expect(await read(await app.fetch("/plain"))).toEqual(timedOut);
  });

  it("a Response as its body fails with a TypeError naming the route, through the error handlers", async () => {
    const { app } = adapter();
    app.get(
      "/users/:id",
      // A cast past the types, which refuse a Response body.
      returns(() => reply(200, new Response("x") as unknown as string)),
    );
    app.use(errorHandler);
    const response = await app.fetch("/users/1");
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      handled:
        "GET /users/:id: reply() cannot send a Response as its body; return the Response itself, which carries its own status.",
    });
  });

  it("an Error as its body goes to the error handlers", async () => {
    const { app } = adapter();
    app.get(
      "/x",
      returns(() => reply(409, new Error("held"))),
    );
    app.use(errorHandler);
    expect(await (await app.fetch("/x")).json()).toEqual({ handled: "held" });
  });

  it("a function as its body is not sent, and warns once per route", async () => {
    const { app, events } = adapter();
    app.get(
      "/fn",
      returns(() => reply(200, () => 1)),
    );
    expect(await read(await app.fetch("/fn"))).toEqual(timedOut);
    expect(await read(await app.fetch("/fn"))).toEqual(timedOut);
    expect(warnings(events)).toEqual([
      "GET /fn: the returns() handler returned a reply(200) holding a function, which cannot be sent as a response body; nothing was sent.",
    ]);
  });

  it("returned after the handler responded, it is ignored with a warning", async () => {
    const { app, events } = adapter();
    app.get(
      "/x",
      returns((_req, res) => {
        res.status(200).send("first");
        return reply(404, { code: "NOT_FOUND" });
      }),
    );
    const response = await app.fetch("/x");
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("first");
    expect(warnings(events)).toEqual([
      "GET /x: the returns() handler returned a reply(404) after it had already responded; the value was ignored.",
    ]);
  });

  it("works from a marked error handler", async () => {
    const { app } = adapter();
    app.get("/x", () => {
      throw new Error("thrown");
    });
    app.use(
      returns(((err: unknown, _req, _res, _next) =>
        reply(503, {
          caught: (err as Error).message,
        })) satisfies RouterErrorMiddlewareHandler),
    );
    const response = await app.fetch("/x");
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ caught: "thrown" });
  });
});
