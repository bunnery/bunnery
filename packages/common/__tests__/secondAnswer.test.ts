/**
 * A second answer on a response already sent is ignored — the first stands,
 * nothing throws — and the router running the request warns once per
 * response through its `logger`, naming the method and path. (Express 5
 * keeps the first answer too, and throws `ERR_HTTP_HEADERS_SENT`.)
 *
 * Every producer is crossed with every other, first and second, through the
 * real pipeline (`router.fetch()`), and through the adapter.
 */
import type { LogEvent } from "../lib/logging";
import type { BunRequest } from "../lib/BunRequest";
import type { BunResponse } from "../lib/BunResponse";
import { describe, expect, it } from "bun:test";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";
import { BunRouter } from "../lib/BunRouter";
import { createTestLogger } from "../lib/logging";
import { makeResponse } from "./helpers";

/** One way to answer a request, and what its answer looks like on the wire. */
interface Producer {
  /** The producer's name, for the test titles. */
  name: string;
  /** Answers `res` with this producer. */
  answer: (req: BunRequest, res: BunResponse) => unknown;
  /** The status this producer's answer carries. */
  status: number;
}

/** This file: a file `sendFile` and `download` can always send. */
const FILE = import.meta.path;

const PRODUCERS: Producer[] = [
  { name: "send", answer: (_req, res) => res.send("x"), status: 200 },
  { name: "json", answer: (_req, res) => res.json({ x: 1 }), status: 200 },
  { name: "jsonp", answer: (_req, res) => res.jsonp({ x: 1 }), status: 200 },
  {
    name: "sendStatus",
    answer: (_req, res) => res.sendStatus(202),
    status: 202,
  },
  {
    name: "redirect",
    answer: (_req, res) => res.redirect("/elsewhere"),
    status: 302,
  },
  { name: "end(chunk)", answer: (_req, res) => res.end("x"), status: 200 },
  { name: "sendFile", answer: (_req, res) => res.sendFile(FILE), status: 200 },
  { name: "download", answer: (_req, res) => res.download(FILE), status: 200 },
  {
    name: "format",
    answer: (_req, res) =>
      res.format({ text: (_r, inner) => void inner.status(203).send("x") }),
    status: 203,
  },
];

/** The warnings in `events`. */
function warnings(events: LogEvent[]): LogEvent[] {
  return events.filter((event) => event.level === "warn");
}

/** The warning for a second answer on `method path`, as it must read. */
function secondAnswerWarning(method: string, path: string) {
  return {
    level: "warn",
    message: `A second answer was sent for ${method} ${path} and was ignored; the first answer stands. Return after sending, or check res.headersSent.`,
    fields: { method, path },
  };
}

/**
 * A router logging into `events`, with `handler` at `GET /items/:id`.
 * `settled()` waits for every handler run so far: `fetch()` resolves on the
 * first answer, before an asynchronous second one (`sendFile`) is ignored.
 */
function routerWith(
  handler: (req: BunRequest, res: BunResponse) => Promise<void> | void,
) {
  const { logger, events } = createTestLogger();
  const router = new BunRouter({ logger });
  const runs: Promise<void>[] = [];
  router.get("/items/:id", (req, res) => {
    const run = Promise.resolve(handler(req, res));
    runs.push(run);
    return run;
  });
  return { router, events, settled: () => Promise.all(runs) };
}

describe("a second answer", () => {
  for (const first of PRODUCERS) {
    for (const second of PRODUCERS) {
      it(`${first.name} then ${second.name}: the first stands, one warning`, async () => {
        const { router, events, settled } = routerWith(async (req, res) => {
          await first.answer(req, res);
          await second.answer(req, res);
        });
        const response = await router.fetch("/items/7?q=1", {
          headers: { accept: "text/plain" },
        });
        expect(response.status).toBe(first.status);
        await settled();
        expect(warnings(events)).toMatchObject([
          secondAnswerWarning("GET", "/items/7"),
        ]);
      });
    }
  }

  for (const producer of PRODUCERS) {
    // The control: a single answer is no second one.
    it(`${producer.name} alone logs nothing`, async () => {
      const { router, events, settled } = routerWith(async (req, res) => {
        await producer.answer(req, res);
      });
      const response = await router.fetch("/items/7", {
        headers: { accept: "text/plain" },
      });
      expect(response.status).toBe(producer.status);
      await settled();
      expect(events).toEqual([]);
    });
  }

  it("warns once per response, however many answers follow", async () => {
    const { router, events } = routerWith((_req, res) => {
      res.send("first");
      res.send("second");
      res.json({ third: true });
      res.sendStatus(500);
    });
    const response = await router.fetch("/items/1");
    expect(await response.text()).toBe("first");
    expect(warnings(events)).toHaveLength(1);

    // And once for each response, not once per router.
    await router.fetch("/items/2");
    expect(warnings(events)).toMatchObject([
      secondAnswerWarning("GET", "/items/1"),
      secondAnswerWarning("GET", "/items/2"),
    ]);
  });

  it("warns for a second answer sent later, after the first went out", async () => {
    const { router, events } = routerWith((_req, res) => {
      res.send("first");
      setTimeout(() => res.json({ late: true }), 5);
    });
    expect(await (await router.fetch("/items/3")).text()).toBe("first");
    const deadline = Date.now() + 2000;
    while (warnings(events).length === 0 && Date.now() < deadline) {
      await Bun.sleep(5);
    }
    expect(warnings(events)).toMatchObject([
      secondAnswerWarning("GET", "/items/3"),
    ]);
  });

  it("names the request's method", async () => {
    const { logger, events } = createTestLogger();
    const router = new BunRouter({ logger });
    router.post("/orders", (_req, res) => {
      res.status(201).json({ id: 1 });
      res.json({ id: 2 });
    });
    const response = await router.fetch("/orders", { method: "POST" });
    expect(response.status).toBe(201);
    expect(warnings(events)).toMatchObject([
      secondAnswerWarning("POST", "/orders"),
    ]);
  });

  it("a bare end() after an answer is not a second one", async () => {
    const { router, events, settled } = routerWith(async (_req, res) => {
      res.send("first");
      await res.end();
    });
    expect(await (await router.fetch("/items/4")).text()).toBe("first");
    await settled();
    expect(events).toEqual([]);
  });

  it("warns through the adapter's logger on the adapter", async () => {
    const { logger, events } = createTestLogger();
    const adapter = new BunHttpAdapter(0, { logger });
    adapter.get("/twice", (_req, res) => {
      res.send("first");
      res.send("second");
    });
    const response = await adapter.fetch("/twice");
    expect(await response.text()).toBe("first");
    expect(warnings(events)).toMatchObject([
      secondAnswerWarning("GET", "/twice"),
    ]);
  });

  it("keeps the first answer when sendFile then fails", async () => {
    // sendFile's failure statuses (a missing file: 404) used to replace an
    // answer already sent; the first stands now.
    const res = await makeResponse();
    res.send("first");
    await res.sendFile("/no/such/file/anywhere");
    const native = await res.getNativeResponse(1000);
    expect(native.status).toBe(200);
    expect(await native.text()).toBe("first");
  });

  for (const [what, file] of [
    ["a missing file", "/no/such/file/anywhere"],
    ["a file", FILE],
  ] as const) {
    it(`warns when an answer came while sendFile looked up ${what}`, async () => {
      // `sendFile` was called first, so its own check passed; the answer
      // that stands came during its `stat`.
      let pending: Promise<unknown> | undefined;
      let answered: BunResponse | undefined;
      const { router, events, settled } = routerWith((_req, res) => {
        pending = res.sendFile(file);
        answered = res.status(201).send("first");
      });
      const response = await router.fetch("/items/5");
      await settled();
      await pending;
      expect(response.status).toBe(201);
      expect(await response.text()).toBe("first");
      // Nor did the lookup's outcome replace it afterwards.
      expect(answered?.settledResponse?.status).toBe(201);
      expect(warnings(events)).toMatchObject([
        secondAnswerWarning("GET", "/items/5"),
      ]);
    });
  }

  it("does nothing outside a router, and never throws", async () => {
    // A response built by hand has no router, so no logger: still ignored.
    const res = await makeResponse();
    res.send("first");
    expect(() => res.json({ second: true })).not.toThrow();
    expect(await (await res.getNativeResponse(1000)).text()).toBe("first");
  });
});
