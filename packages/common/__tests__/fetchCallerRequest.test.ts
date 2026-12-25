/**
 * A socket-free `fetch()` handed the caller's own `Request` serves a copy of
 * it, made once at entry: `req.request` is that copy for the whole request,
 * so a handler's header changes (`setHeader`, `removeHeader`, `replaceBody`)
 * are made in place on it and every accessor sees them, while the caller's
 * object keeps the headers it had. The copy is one object from start to end,
 * so state kept against it is found after a header write. The natives that
 * need the request the caller holds (its signal, the server's `requestIP()`,
 * `timeout()` and `upgrade()`) are given the caller's. A served request, and
 * a `fetch()` given a path or a `RequestInit`, are never copied.
 */
import type { SocketAddress } from "bun";
import type { BunRequest } from "../lib/BunRequest";
import { X509Certificate } from "node:crypto";
import { afterAll, describe, expect, it } from "bun:test";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";
import { BunRouter, openSocketFree } from "../lib/BunRouter";
import { noopLogger } from "../lib/logging";
import { clientCertificate } from "../lib/mtls/index";
import { testCa } from "../lib/mtls/testing";
import { SOCKET_FREE } from "../lib/utils/general";

/** What a handler saw of its request's headers, through every accessor, after its writes. */
interface Seen {
  /** `x-added` through `get`, `getHeader`, `headers`, `headersObj`, `headersDistinct`, `rawHeaders`, `request.headers` and `webRequest().headers`. */
  added: unknown[];
  /** Whether `x-removed` is absent from each of those, and from `hasHeader`. */
  removed: boolean[];
  /** `req.headers["content-type"]` after `replaceBody`. */
  type: unknown;
  /** Whether `req.headersObj` is the native request's own object. */
  inPlace: boolean;
}

/** A router whose middleware rewrites the request's headers and body, and whose route reports what it sees. */
function rewriting<T extends BunRouter | BunHttpAdapter>(target: T): T {
  target.use(async (req, _res, next) => {
    await req.replaceBody(
      new TextEncoder().encode('{"a":1}'),
      "application/json",
    );
    req.setHeader("x-added", "by the server");
    req.removeHeader("x-removed");
    next();
  });
  target.post("/x", (req, res) => {
    res.json({ body: req.body, seen: seen(req) });
  });
  return target;
}

function seen(req: BunRequest): Seen {
  const raw = req.rawHeaders.map((entry) => entry.toLowerCase());
  const web = req.webRequest().headers;
  return {
    added: [
      req.get("x-added"),
      req.getHeader("x-added"),
      req.headers["x-added"],
      req.headersObj.get("x-added"),
      req.headersDistinct["x-added"],
      raw.includes("x-added"),
      req.request.headers.get("x-added"),
      web.get("x-added"),
    ],
    removed: [
      req.get("x-removed") === null,
      req.getHeader("x-removed") === null,
      req.headers["x-removed"] === undefined,
      !req.headersObj.has("x-removed"),
      req.headersDistinct["x-removed"] === undefined,
      !raw.includes("x-removed"),
      !req.request.headers.has("x-removed"),
      !web.has("x-removed"),
      !req.hasHeader("x-removed"),
    ],
    type: req.headers["content-type"],
    inPlace: req.headersObj === req.request.headers,
  };
}

const ADDED = [
  "by the server",
  "by the server",
  "by the server",
  "by the server",
  ["by the server"],
  true,
  "by the server",
  "by the server",
];

/** The caller's request: a body, its own type, and a header the server removes. */
function callerRequest(): Request {
  return new Request("http://localhost/x", {
    method: "POST",
    headers: {
      "content-type": "text/plain",
      "x-removed": "kept by the caller",
    },
    body: "sealed bytes",
  });
}

const CALLER_HEADERS: [string, string][] = [
  ["content-type", "text/plain"],
  ["x-removed", "kept by the caller"],
];

const TARGETS = [
  ["BunRouter", () => new BunRouter()],
  ["BunHttpAdapter", () => new BunHttpAdapter(0, { logger: noopLogger })],
] as const;

describe("fetch() handed the caller's Request", () => {
  for (const [name, make] of TARGETS) {
    it(`${name}: every accessor sees the handlers' changes; the caller's headers stay as they were`, async () => {
      const request = callerRequest();
      const answer = await rewriting(make()).fetch(request);
      expect(answer.status).toBe(200);
      expect(await answer.json()).toEqual({
        body: { a: 1 },
        seen: {
          added: ADDED,
          removed: Array.from({ length: 9 }, () => true),
          type: "application/json",
          inPlace: true,
        },
      });
      expect([...request.headers]).toEqual(CALLER_HEADERS);
    });

    it(`${name}: req.request is one copy for the whole request, marked; the caller's is not`, async () => {
      const target = make();
      const held: Request[] = [];
      target.use((req, _res, next) => {
        held.push(req.request);
        req.setHeader("x-one", "1");
        next();
      });
      target.use((req, _res, next) => {
        held.push(req.request);
        req.removeHeader("x-one");
        next();
      });
      target.get("/r", (req, res) => {
        held.push(req.request);
        res.json({
          marked:
            (req.request as { [SOCKET_FREE]?: unknown })[SOCKET_FREE] !==
            undefined,
        });
      });
      const request = new Request("http://localhost/r#frag", {
        headers: { accept: "application/json" },
      });
      expect(await (await target.fetch(request)).json()).toEqual({
        marked: true,
      });
      expect(held).toHaveLength(3);
      expect(new Set(held).size).toBe(1);
      expect(held[0]).not.toBe(request);
      expect(held[0]?.url).toBe("http://localhost/r");
      expect(
        (request as { [SOCKET_FREE]?: unknown })[SOCKET_FREE],
      ).toBeUndefined();
    });
  }

  it("keeps headers a handler assigned to headersObj itself", async () => {
    const router = new BunRouter();
    router.get("/own", (req, res) => {
      const own = new Headers({ "x-own": "1" });
      req.headersObj = own;
      req.setHeader("x-more", "2");
      res.json({
        same: req.headersObj === own,
        more: own.get("x-more"),
        native: req.request.headers.get("x-more"),
      });
    });
    const request = new Request("http://localhost/own");
    expect(await (await router.fetch(request)).json()).toEqual({
      same: true,
      more: "2",
      native: null,
    });
    expect([...request.headers]).toHaveLength(0);
  });

  it("a foreign request-like, which cannot be copied, still keeps its headers: they are copied on the first write", async () => {
    const headers = new Headers({ "x-removed": "kept by the caller" });
    const foreign = {
      url: "http://localhost/f",
      method: "GET",
      headers,
      signal: {},
      body: null,
      bodyUsed: false,
      arrayBuffer: async () => new ArrayBuffer(0),
    } as unknown as Request;
    const router = new BunRouter();
    router.get("/f", (req, res) => {
      req.setHeader("x-added", "by the server");
      req.removeHeader("x-removed");
      res.json({
        added: req.get("x-added"),
        removed: !req.headersObj.has("x-removed"),
        served: req.request === foreign,
      });
    });
    expect(await (await router.fetch(foreign)).json()).toEqual({
      added: "by the server",
      removed: true,
      served: true,
    });
    expect([...headers]).toEqual([["x-removed", "kept by the caller"]]);
  });
});

describe("the caller's body", () => {
  for (const [name, make] of TARGETS) {
    it(`${name}: one already read reads as it did, used`, async () => {
      const target = make();
      target.post("/u", async (req, res) => {
        let web: string;
        try {
          web = await req.webRequest().text();
        } catch {
          web = "throws";
        }
        res.json({ body: req.body ?? null, used: req.request.bodyUsed, web });
      });
      for (const length of [true, false]) {
        const request = new Request("http://localhost/u", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(length ? { "content-length": "7" } : {}),
          },
          body: '{"k":1}',
        });
        await request.text();
        expect(await (await target.fetch(request)).json()).toEqual({
          body: null,
          used: true,
          web: "throws",
        });
      }
    });

    it(`${name}: one locked by a reader of the caller's reads as used, and the caller's reader keeps it`, async () => {
      const target = make();
      target.post("/l", (req, res) => {
        res.json({ body: req.body ?? null, used: req.request.bodyUsed });
      });
      const request = new Request("http://localhost/l", {
        method: "POST",
        headers: { "content-type": "text/plain" },
        body: "mine",
      });
      const reader = request.body!.getReader();
      expect(await (await target.fetch(request)).json()).toEqual({
        body: null,
        used: true,
      });
      let text = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        text += new TextDecoder().decode(value);
      }
      expect(text).toBe("mine");
    });
  }

  it("a stream is handed over unread at entry, never buffered", async () => {
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          pulled += 1;
          controller.enqueue(new Uint8Array(1024));
          controller.close();
        },
      },
      { highWaterMark: 0 },
    );
    const request = new Request("http://localhost/s", {
      method: "POST",
      body: stream,
      duplex: "half",
    });
    const exchange = openSocketFree(request);
    await Bun.sleep(5);
    expect(pulled).toBe(0);
    expect(exchange.request).not.toBe(request);
    expect(exchange.original).toBe(request);
    expect((await exchange.request.arrayBuffer()).byteLength).toBe(1024);
    expect(pulled).toBe(1);
  });

  it("a 64 MiB streamed upload passes through with the memory near flat", async () => {
    const MiB = 1 << 20;
    const total = 64 * MiB;
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          if (sent >= total) {
            controller.close();
            return;
          }
          sent += MiB;
          // A fresh chunk each time, its pages touched, so a copy that
          // buffered would hold 64 MiB of resident memory.
          controller.enqueue(new Uint8Array(MiB).fill(sent & 0xff));
        },
      },
      { highWaterMark: 0 },
    );
    const app = new BunHttpAdapter(0, {
      logger: noopLogger,
      request: { parseBody: false },
    });
    let peak = 0;
    app.post("/up", async (req, res) => {
      let received = 0;
      for await (const part of req.request.body!) {
        received += (part as Uint8Array).byteLength;
        if (received % (16 * MiB) === 0) {
          Bun.gc(true);
          peak = Math.max(peak, process.memoryUsage().rss);
        }
      }
      res.json({ received });
    });
    Bun.gc(true);
    const before = process.memoryUsage().rss;
    const answer = await app.fetch(
      new Request("http://localhost/up", {
        method: "POST",
        body: stream,
        duplex: "half",
      }),
    );
    expect(await answer.json()).toEqual({ received: total });
    // Buffered, the copy would hold the whole 64 MiB (measured: +67 MiB).
    expect(peak - before).toBeLessThan(24 * MiB);
  });

  /**
   * The trade-off of the copy: the caller's body is the copy's. Once the
   * handlers read it (with the default parsing, as the request is built),
   * the caller's `Request` is used, and handing it to a second `fetch()`
   * after a 404 gives that one no body. A body nothing read can still be
   * read from a streamed `Request`; Bun 1.4.2 moves an in-memory body at
   * entry (measured), so that half is a streamed body.
   */
  it("pins the trade-off: once read, the caller's Request is used, and a retry gets no body", async () => {
    const first = new BunRouter();
    first.post("/elsewhere", (_req, res) => res.send("no"));
    const second = new BunRouter();
    second.post("/x", (req, res) => {
      res.json({ body: req.body ?? null });
    });
    const request = new Request("http://localhost/x", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: '{"k":1}',
    });
    expect((await first.fetch(request)).status).toBe(404);
    expect(request.bodyUsed).toBe(true);
    expect(await (await second.fetch(request)).json()).toEqual({ body: null });

    // Unread (`parseBody: false`, nothing reads it), a streamed body is
    // still the caller's to send again.
    const unparsed = () =>
      new BunHttpAdapter(0, {
        logger: noopLogger,
        request: { parseBody: false },
      });
    const skip = unparsed();
    skip.post("/elsewhere", (_req, res) => res.send("no"));
    const read = unparsed();
    read.post("/x", async (req, res) => {
      res.json({ text: await req.request.text() });
    });
    const streamed = new Request("http://localhost/x", {
      method: "POST",
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode("again"));
          controller.close();
        },
      }),
      duplex: "half",
    });
    expect((await skip.fetch(streamed)).status).toBe(404);
    expect(await (await read.fetch(streamed)).json()).toEqual({
      text: "again",
    });
  });
});

describe("the natives get the caller's request", () => {
  it("serverFor() gives requestIP(), timeout() and upgrade() the caller's request in the copy's place", () => {
    const request = new Request("http://localhost/n");
    const exchange = openSocketFree(request);
    const calls: [string, unknown, unknown[]][] = [];
    const server = {
      port: 1234,
      requestIP(r: Request) {
        calls.push(["requestIP", r, []]);
        return null;
      },
      timeout(r: Request, seconds: number) {
        calls.push(["timeout", r, [seconds]]);
      },
      upgrade(r: Request, options?: unknown) {
        calls.push(["upgrade", r, [options]]);
        return false;
      },
      other(r: Request) {
        calls.push(["other", r, []]);
        return this === server;
      },
    };
    const seenBy = exchange.serverFor(server);
    seenBy.requestIP(exchange.request);
    seenBy.timeout(exchange.request, 0);
    seenBy.upgrade(exchange.request, { data: 1 });
    expect(seenBy.other(exchange.request)).toBe(true);
    expect(seenBy.port).toBe(1234);
    expect(calls).toEqual([
      ["requestIP", request, []],
      ["timeout", request, [0]],
      ["upgrade", request, [{ data: 1 }]],
      ["other", exchange.request, []],
    ]);
    // Negative control: a request of no copy gets the server itself.
    const plain = openSocketFree("/n");
    expect(plain.serverFor(server)).toBe(server);
  });

  it("a named peer is reported over the copy", async () => {
    for (const [, make] of TARGETS) {
      const target = make();
      target.get("/ip", (req, res) => {
        res.json({ ip: req.ip, socket: req.socket.remoteAddress ?? null });
      });
      const answer = await target.fetch(new Request("http://localhost/ip"), {
        remoteAddress: "10.0.0.4",
      });
      expect(await answer.json()).toEqual({
        ip: "10.0.0.4",
        socket: "10.0.0.4",
      });
    }
  });

  it("a request a listening adapter served, handed back to its fetch(), reports its socket", async () => {
    const app = new BunHttpAdapter(0, { logger: noopLogger });
    let hops = 0;
    app.get("/hop", async (req, res) => {
      hops += 1;
      if (hops === 1) {
        // The served request again, socket-free: copied, so its socket is
        // known to the server only through the caller's.
        res.send(await app.fetch(req.request));
        return;
      }
      res.json({
        copied:
          (req.request as { [SOCKET_FREE]?: unknown })[SOCKET_FREE] !==
          undefined,
        socket: req.socket.remoteAddress ?? null,
      });
    });
    await app.listen(0);
    try {
      const answer = await fetch(`http://127.0.0.1:${app.listeningPort}/hop`);
      expect(await answer.json()).toEqual({
        copied: true,
        socket: "127.0.0.1",
      });
    } finally {
      await app.close();
    }
  });

  it("Bun.serve({ fetch: (r) => app.fetch(r) }): the peer, the client leaving, the server-sent stream", async () => {
    for (const [name, make] of TARGETS) {
      const target = make();
      let left: (reason: unknown) => void = () => {};
      const leaving = new Promise<unknown>((resolve) => {
        left = resolve;
      });
      let started: () => void = () => {};
      const waiting = new Promise<void>((resolve) => {
        started = resolve;
      });
      target.get("/ip", (req, res) => {
        res.json({ ip: req.ip });
      });
      target.get("/wait", (req, res) => {
        req.setHeader("x-written", "1");
        req.signal.addEventListener("abort", () => left(req.signal.reason), {
          once: true,
        });
        started();
        res.write("open");
      });
      target.get("/events", async (_req, res) => {
        // `res.sse()` exempts the request from Bun's `idleTimeout` through
        // `server.timeout(req.request, 0)`, given the caller's request here.
        const stream = res.sse();
        await stream.send({ data: "one" });
        stream.close();
      });
      const server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch: (request, served) =>
          target.fetch(request, {
            remoteAddress: (served.requestIP(request) as SocketAddress).address,
          }),
      });
      try {
        const base = `http://127.0.0.1:${server.port}`;
        expect(await (await fetch(`${base}/ip`)).json(), name).toEqual({
          ip: "127.0.0.1",
        });
        const events = await (await fetch(`${base}/events`)).text();
        expect(events, name).toContain("data: one");
        const controller = new AbortController();
        const pending = fetch(`${base}/wait`, {
          signal: controller.signal,
        }).then(
          async (response) => await response.text(),
          () => "aborted",
        );
        await waiting;
        controller.abort();
        await pending;
        expect(((await leaving) as DOMException | undefined)?.name, name).toBe(
          "AbortError",
        );
      } finally {
        await server.stop(true);
      }
    }
  });

  const ca = testCa();
  const billing = ca.client("billing-api");
  afterAll(() => ca.cleanup());

  it("a client certificate vouched for is reported over the copy, after a header write", async () => {
    const router = new BunRouter();
    router.get("/who", (req, res) => {
      req.setHeader("x-written", "1");
      res.json({ thumbprint: clientCertificate(req)?.thumbprint ?? null });
    });
    const certificate = new X509Certificate(billing.cert);
    const answer = await router.fetch(new Request("http://localhost/who"), {
      clientCertificate: certificate,
    });
    expect(
      ((await answer.json()) as { thumbprint: string | null }).thumbprint,
    ).toBeString();
  });
});

describe("no copy where nobody else holds the request", () => {
  it("fetch() given a path and a RequestInit writes in place", async () => {
    const answer = await rewriting(new BunRouter()).fetch("/x", {
      method: "POST",
      headers: { "content-type": "text/plain", "x-removed": "1" },
      body: "sealed bytes",
    });
    expect(((await answer.json()) as { seen: Seen }).seen).toMatchObject({
      added: ADDED,
      type: "application/json",
      inPlace: true,
    });
  });

  it("a served request is the one Bun received, never copied, and writes in place", async () => {
    const served = new BunHttpAdapter(0, { logger: noopLogger });
    const received: Request[] = [];
    served.use((req, _res, next) => {
      received.push(req.request);
      next();
    });
    rewriting(served);
    let given: Request | undefined;
    const server = Bun.serve({
      port: 0,
      fetch: async (request, bunServer) => {
        given = request;
        // What the adapter's own `Bun.serve` handler calls.
        const answer = await (
          served as unknown as {
            handleNativeRequest: (
              r: Request,
              s: typeof bunServer,
            ) => Promise<Response | undefined>;
          }
        ).handleNativeRequest(request, bunServer);
        return answer ?? new Response(null, { status: 500 });
      },
    });
    try {
      const answer = await fetch(`http://127.0.0.1:${server.port}/x`, {
        method: "POST",
        headers: { "content-type": "text/plain", "x-removed": "1" },
        body: "sealed bytes",
      });
      expect(((await answer.json()) as { seen: Seen }).seen).toMatchObject({
        added: ADDED,
        type: "application/json",
        inPlace: true,
      });
      expect(received).toHaveLength(1);
      expect(received[0]).toBe(given!);
      expect(
        (given as { [SOCKET_FREE]?: unknown } | undefined)?.[SOCKET_FREE],
      ).toBeUndefined();
    } finally {
      await server.stop(true);
    }
  });
});
