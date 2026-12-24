/**
 * `requestId()`, `req.id` and `req.log`: an id made when none is believed,
 * an incoming one believed only from a trusted proxy and only when it is
 * well formed, echoed on every answer, and bound into the request's logger.
 * Each guard has its negative control beside it.
 */
import { describe, expect, it } from "bun:test";
import type { RequestIdOptions } from "../lib";
import {
  BunHttpAdapter,
  BunRouter,
  ConfigError,
  createTestLogger,
  requestId,
} from "../lib";
import { makeRequest } from "./helpers";

const UUID_V7 =
  /^[\da-f]{8}-[\da-f]{4}-7[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/;

/** An adapter with `requestId(options)` first and a route echoing `req.id`. */
function app(
  options?: RequestIdOptions,
  adapter: ConstructorParameters<typeof BunHttpAdapter>[1] = {},
): BunHttpAdapter {
  const server = new BunHttpAdapter(0, { logger: () => {}, ...adapter });
  if (options !== undefined) {
    server.use(requestId(options));
  }
  server.get("/id", (req, res) => {
    res.send(req.id);
  });
  return server;
}

/** The id the route answered and the one the response header carries. */
async function ids(
  server: BunHttpAdapter,
  init: { header?: string; remoteAddress?: string; name?: string } = {},
): Promise<{ body: string; header: string | null }> {
  const name = init.name ?? "x-request-id";
  const response = await server.fetch("/id", {
    headers: init.header === undefined ? {} : { [name]: init.header },
    ...(init.remoteAddress === undefined
      ? {}
      : { remoteAddress: init.remoteAddress }),
  });
  return { body: await response.text(), header: response.headers.get(name) };
}

describe("requestId(): making and echoing", () => {
  it("makes a time-ordered id when the request has none, and echoes it", async () => {
    const { body, header } = await ids(app({}));
    expect(body).toMatch(UUID_V7);
    expect(header).toBe(body);
  });

  it("makes a different id per request, in time order", async () => {
    const server = app({});
    const first = (await ids(server)).body;
    const second = (await ids(server)).body;
    expect(first).not.toBe(second);
    expect([second, first].sort()).toEqual([first, second]);
  });

  it("echoes the id on an error answer and on a 404", async () => {
    const server = new BunHttpAdapter(0, { logger: () => {} });
    server.use(requestId());
    server.get("/boom", () => {
      throw new Error("boom");
    });
    const boom = await server.fetch("/boom");
    expect(boom.status).toBe(500);
    expect(boom.headers.get("x-request-id")).toMatch(UUID_V7);
    const missing = await server.fetch("/nowhere");
    expect(missing.status).toBe(404);
    expect(missing.headers.get("x-request-id")).toMatch(UUID_V7);
  });

  it("uses `header` and `generate`", async () => {
    let n = 0;
    const server = app({ header: "X-Trace-Ref", generate: () => `ref-${++n}` });
    expect(await ids(server, { name: "x-trace-ref" })).toEqual({
      body: "ref-1",
      header: "ref-1",
    });
  });
});

describe("requestId(): believing an incoming id", () => {
  const proxied = { trustProxy: "loopback" } as const;

  it("believes a trusted proxy's id (the default, trust: 'proxy')", async () => {
    const server = app({}, proxied);
    expect(
      await ids(server, {
        header: "edge-01:a.b_c-d",
        remoteAddress: "127.0.0.1",
      }),
    ).toEqual({ body: "edge-01:a.b_c-d", header: "edge-01:a.b_c-d" });
  });

  it("replaces an id from a peer trustProxy does not trust", async () => {
    const server = app({}, proxied);
    const { body } = await ids(server, {
      header: "client-chosen",
      remoteAddress: "203.0.113.9",
    });
    expect(body).toMatch(UUID_V7);
  });

  it("replaces every incoming id with trustProxy off", async () => {
    const { body } = await ids(app({}), {
      header: "client-chosen",
      remoteAddress: "127.0.0.1",
    });
    expect(body).toMatch(UUID_V7);
  });

  it("replaces a hostile id even from a trusted proxy", async () => {
    const server = app({}, proxied);
    for (const hostile of [
      "x".repeat(129),
      "x".repeat(4096),
      "a b",
      "<script>",
      "id\u007F",
      "ok/../etc",
      "",
    ]) {
      const { body } = await ids(server, {
        header: hostile,
        remoteAddress: "127.0.0.1",
      });
      expect(body, JSON.stringify(hostile)).toMatch(UUID_V7);
    }
    // The longest believed id is 128 characters.
    const longest = "x".repeat(128);
    expect(
      (await ids(server, { header: longest, remoteAddress: "127.0.0.1" })).body,
    ).toBe(longest);
  });

  it("negative control: trust: true believes anyone's well-formed id", async () => {
    const { body } = await ids(app({ trust: true }), {
      header: "client-chosen",
      remoteAddress: "203.0.113.9",
    });
    expect(body).toBe("client-chosen");
  });

  it("trust: false believes no one, a trusted proxy included", async () => {
    const { body } = await ids(app({ trust: false }, proxied), {
      header: "edge-01",
      remoteAddress: "127.0.0.1",
    });
    expect(body).toMatch(UUID_V7);
  });
});

describe("req.log", () => {
  it("binds the request id into every event logged through it", async () => {
    const { logger, events } = createTestLogger();
    const server = new BunHttpAdapter(0, { logger });
    server.use(requestId({ trust: true }));
    server.get("/x", (req, res) => {
      req.log.info("hello", { n: 1 });
      req.log.warn("again");
      res.send(req.id);
    });
    await server.fetch("/x", { headers: { "x-request-id": "r-42" } });
    const mine = events.filter(
      (event) => event.message !== "pipeline layer executed",
    );
    expect(
      mine.map((event) => [event.message, event.bindings.requestId]),
    ).toEqual([
      ["hello", "r-42"],
      ["again", "r-42"],
    ]);
    expect(mine[0].fields).toEqual({ n: 1 });
  });

  it("is the router's logger with nothing bound under log: false", async () => {
    const { logger } = createTestLogger();
    const server = new BunHttpAdapter(0, { logger });
    server.use(requestId({ log: false }));
    let same = false;
    server.get("/x", (req, res) => {
      same = req.log === server.logger;
      void res.end();
    });
    await server.fetch("/x");
    expect(same).toBe(true);
  });

  it("is made lazily from the router's logger without requestId()", async () => {
    const { logger, events } = createTestLogger();
    const router = new BunRouter({ logger });
    let id = "";
    router.get("/x", (req, res) => {
      req.log.info("lazy");
      id = req.id;
      void res.end();
    });
    await router.fetch("/x");
    expect(events.at(-1)?.message).toBe("lazy");
    expect(events.at(-1)?.bindings.requestId).toBe(id);
  });

  it("rebinds after a new id, and keeps an assigned logger", async () => {
    const req = await makeRequest();
    const before = req.log;
    req.id = "new-id";
    expect(req.log).not.toBe(before);
    const { logger, events } = createTestLogger();
    req.log.info("x");
    req.log = logger;
    req.id = "newer";
    expect(req.log).toBe(logger);
    req.log.info("mine");
    expect(events.map((event) => event.message)).toEqual(["mine"]);
  });
});

describe("req.id without requestId()", () => {
  it("is made on first read, once, and never taken from the header", async () => {
    const req = await makeRequest({
      headers: { "x-request-id": "from-the-client" },
    });
    const id = req.id;
    expect(id).toMatch(UUID_V7);
    expect(req.id).toBe(id);
    const other = await makeRequest();
    expect(other.id).not.toBe(id);
  });

  it("is assignable", async () => {
    const req = await makeRequest();
    req.id = "assigned";
    expect(req.id).toBe("assigned");
  });
});

describe("requestId(): options are checked once, when built", () => {
  it.each([
    [
      { header: "bad header" },
      'requestId(): header must be a header name, got "bad header"',
    ],
    [{ header: "" }, 'requestId(): header must be a header name, got ""'],
    [
      { trust: "always" },
      'requestId(): trust must be "proxy", true or false, got "always"',
    ],
    [{ generate: "uuid" }, "requestId(): generate must be a function"],
    [{ log: "yes" }, "requestId(): log must be true or false"],
  ])("%p", (options, message) => {
    expect(() => requestId(options as unknown as RequestIdOptions)).toThrow(
      new ConfigError(message),
    );
  });

  it("refuses a non-object", () => {
    expect(() => requestId(null as unknown as RequestIdOptions)).toThrow(
      ConfigError,
    );
  });
});
