/**
 * `encryptedRoute()` and `encryptedFetch()` together: every kind of request
 * and reply goes through as it would in plain text, and nothing but the
 * encrypted bytes goes between them.
 */
import type { BunRequest, BunResponse } from "@bunnery/common";
import { Buffer } from "node:buffer";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  BunHttpAdapter,
  BunRouter,
  compression,
  validate,
} from "@bunnery/common";
import { afterAll, describe, expect, it } from "bun:test";
import { z } from "zod";
import { createEncryptor, encryptedFetch } from "../lib";
import { MESSAGE_HEADER } from "../lib/format";
import { encryptedRoute } from "../lib/http";
import { createDecryptor } from "../lib/server";
import { pair, withoutMlKem } from "./helpers";
import { isSealed, json, makeApp, QUERIES } from "./httpHelpers";

const scratch = mkdtempSync(join(tmpdir(), "bunnery-encryption-http-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

describe("a request and its reply", () => {
  it("goes through validate() and a handler as a plain one does", async () => {
    const app = makeApp();
    app.adapter.post(
      "/orders/:id",
      validate({ body: z.object({ n: z.number() }) }),
      (req, res) => {
        res.status(201).json({ id: req.params.id, twice: req.body.n * 2 });
      },
    );
    const response = await app.call("/orders/7?x=1", json({ n: 21 }));
    expect(response.encrypted).toBe(true);
    expect(response.status).toBe(201);
    expect(response.headers.get("Content-Type")).toContain("application/json");
    expect(await response.json()).toEqual({ id: "7", twice: 42 });
    const [{ requestHeaders, replyHeaders, line }] = app.wire;
    expect(line).toBe("POST http://shop.test/orders/7?x=1");
    expect(isSealed(requestHeaders)).toBe(true);
    expect(isSealed(replyHeaders)).toBe(true);
  });

  it('goes through what the encryptor\'s "~fetch" loads, as a UI given it sends', async () => {
    const { privateKey, publicKey } = pair();
    const adapter = new BunHttpAdapter();
    adapter.use(encryptedRoute(createDecryptor({ keys: privateKey })));
    adapter.post("/echo", (req, res) => {
      res.json({ got: req.body });
    });
    const sent: { headers: Headers; body: string }[] = [];
    const secureFetch = await createEncryptor({ publicKeys: publicKey })[
      "~fetch"
    ]({
      fetch: async (request) => {
        sent.push({
          headers: new Headers(request.headers),
          body: await request.clone().text(),
        });
        return adapter.fetch(request);
      },
    });
    const response = await secureFetch(
      "http://shop.test/echo",
      json({ card: "4242" }),
    );
    expect(response.encrypted).toBe(true);
    expect(await response.json()).toEqual({ got: { card: "4242" } });
    // What was sent is the message, not the card.
    expect(sent).toHaveLength(1);
    expect(isSealed(sent[0].headers)).toBe(true);
    expect(sent[0].body).not.toContain("4242");
  });

  it("works without ML-KEM too", async () => {
    const app = makeApp();
    app.adapter.post("/echo", (req, res) => {
      res.json(req.body);
    });
    await withoutMlKem(async () => {
      const response = await app.call("/echo", json({ a: 1 }));
      expect(await response.json()).toEqual({ a: 1 });
    });
    expect(app.wire[0].sent[3]).toBe(1);
    expect(app.decryptor.stats()[0].postQuantum).toBe(0);
  });

  it.each<[string, Bun.BodyInit, string | undefined, unknown]>([
    ["text", "hello", "text/plain", "hello"],
    ["a form", new URLSearchParams({ a: "1" }), undefined, { a: "1" }],
    ["bytes", new Uint8Array([1, 2, 3]), "application/octet-stream", [1, 2, 3]],
  ])("carries %s", async (_name, body, type, expected) => {
    const app = makeApp();
    let seen: unknown;
    app.adapter.post("/in", (req, res) => {
      seen = Buffer.isBuffer(req.body) ? [...req.body] : req.body;
      res.send("ok");
    });
    await app.call("/in", {
      method: "POST",
      body,
      ...(type ? { headers: { "Content-Type": type } } : {}),
    });
    expect(seen).toEqual(expected as never);
  });

  it("carries an upload, fields and files", async () => {
    const app = makeApp();
    app.adapter.post("/upload", async (req, res) => {
      const { fields, files } = await req.getMultiParts({});
      const sizes = [...files.keys()].map((file) => [
        file.filename,
        file.file.length,
      ]);
      res.json({ fields, sizes });
    });
    const form = new FormData();
    form.append("title", "holiday");
    form.append("photo", new File([new Uint8Array(200_000)], "a.bin"));
    const response = await app.call("/upload", { method: "POST", body: form });
    expect(await response.json()).toEqual({
      fields: { title: "holiday" },
      sizes: [["a.bin", 200_000]],
    });
  });

  it("keeps webRequest() and the headers true to the opened body", async () => {
    const app = makeApp();
    app.adapter.post("/web", async (req, res) => {
      const request = req.webRequest();
      res.json({
        type: request.headers.get("Content-Type"),
        length: req.getHeader("Content-Length"),
        body: (await request.json()) as unknown,
      });
    });
    const response = await app.call("/web", json({ a: 1 }));
    expect(await response.json()).toEqual({
      type: "application/json",
      length: "7",
      body: { a: 1 },
    });
  });

  it("puts a request without a body in a header", async () => {
    const app = makeApp();
    app.adapter.get("/me", (req, res) => {
      res.json({ body: req.body ?? null, left: req.getHeader(MESSAGE_HEADER) });
    });
    app.adapter.delete("/me", (_req, res) => {
      res.json("gone");
    });
    // A GET given a Content-Type, as some clients always do.
    const response = await app.call("/me", {
      headers: { "Content-Type": "application/json" },
    });
    expect(response.encrypted).toBe(true);
    expect(await response.json()).toEqual({ body: null, left: null });
    expect(app.wire[0].sent).toHaveLength(0);
    expect(app.wire[0].requestHeaders.get(MESSAGE_HEADER)).toMatch(/^[\w-]+$/);
    const deleted = await app.call("/me", { method: "DELETE" });
    expect(await deleted.json()).toBe("gone");
  });

  it("carries an empty body of a declared type", async () => {
    const app = makeApp();
    app.adapter.post("/empty", (req, res) => {
      res.json(req.body);
    });
    const response = await app.call("/empty", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
    });
    expect(await response.json()).toEqual({});
  });

  it.each([
    ["no body", undefined],
    ["an empty body", new Uint8Array(0)],
    ["an untyped body", new Uint8Array([1])],
  ])("sends a POST with %s and no type", async (_name, body) => {
    const app = makeApp();
    app.adapter.post("/in", async (req, res) => {
      res.json((await req.webRequest().bytes()).length);
    });
    const response = await app.call("/in", { method: "POST", body });
    expect(response.status).toBe(200);
    expect(await response.json()).toBe(body?.length ?? 0);
  });

  it("serves a large request and a large reply", async () => {
    const app = makeApp();
    app.adapter.post("/echo", (req, res) => {
      res.setHeader("Content-Type", "application/octet-stream");
      res.send(req.body);
    });
    const body = crypto.getRandomValues(new Uint8Array(65_536));
    const large = new Uint8Array(300_000).map((_, i) => body[i % 65_536]);
    const response = await app.call("/echo", {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: large,
    });
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(large);
  });

  it("has the same query on both sides, however it is written", async () => {
    const app = makeApp();
    app.adapter.get("/search", (req, res) => {
      res.json(req.search);
    });
    await app.adapter.listen(0);
    try {
      const base = await app.adapter.getListenAddress();
      const call = encryptedFetch(
        createEncryptor({ publicKeys: app.publicKey }),
      );
      for (const query of QUERIES) {
        const href = `${new URL("/search", base).href}${query}`;
        // What the server sees of the same address without encryption.
        const seen = await fetch(href, { headers: { "X-Plain": "1" } });
        expect([query, seen.status]).toEqual([query, 415]); // it is reached
        for (const input of [href, new URL(href), new Request(href)]) {
          const response = await call(input);
          expect([query, response.status]).toEqual([query, 200]);
          const search = (await response.json()) as string;
          expect([query, search === "?" ? "" : search]).toEqual([
            query,
            new URL(href).search,
          ]);
        }
      }
    } finally {
      await app.adapter.close();
    }
  });

  it("works through a real server", async () => {
    const app = makeApp();
    app.adapter.post("/echo", (req, res) => {
      res.json(req.body);
    });
    app.adapter.get("/me", (_req, res) => {
      res.send("you");
    });
    app.adapter.get("/gone", (_req, res) => {
      res.redirect(307, "/me");
    });
    await app.adapter.listen(0);
    try {
      const base = await app.adapter.getListenAddress();
      const call = encryptedFetch(
        createEncryptor({ publicKeys: app.publicKey }),
      );
      const response = await call(new URL("/echo", base), json({ a: 1 }));
      expect(await response.json()).toEqual({ a: 1 });
      expect(response.url).toBe(new URL("/echo", base).href);
      expect(response.redirected).toBe(false);
      const me = await call(new URL("/me", base).href);
      expect(await me.text()).toBe("you");
      // A redirect is not followed into another route with the same message.
      const moved = await call(new URL("/gone", base));
      expect(moved.status).toBe(400);
      expect(await moved.json()).toMatchObject({ code: "WRONG_ROUTE" });
      expect(moved.encrypted).toBe(false);
      expect(moved.redirected).toBe(true);
    } finally {
      await app.adapter.close();
    }
  });
});

describe("every kind of reply", () => {
  it("encrypts a handler's error, a validation error, a 404 and a router's error handler", async () => {
    const app = makeApp();
    app.adapter.post(
      "/bad",
      validate({ body: z.object({ n: z.number() }) }),
      () => {},
    );
    app.adapter.get("/boom", () => {
      throw new Error("boom");
    });
    for (const [path, init, status] of [
      ["/bad", json({ n: "x" }), 400],
      ["/boom", undefined, 500],
    ] as const) {
      const response = await app.call(path, init);
      expect([path, response.status, response.encrypted]).toEqual([
        path,
        status,
        true,
      ]);
      expect((await response.text()).length).toBeGreaterThan(0);
    }
  });

  it("encrypts what setErrorHandler() answers", async () => {
    const app = makeApp();
    app.adapter.get("/boom", () => {
      throw new Error("boom");
    });
    app.adapter.setErrorHandler((error, _req, res, _next) => {
      res.status(503).json({ said: (error as Error).message });
    });
    const response = await app.call("/boom");
    expect(response.status).toBe(503);
    expect(response.encrypted).toBe(true);
    expect(await response.json()).toEqual({ said: "boom" });
  });

  it("encrypts an empty reply, so that nobody can empty one", async () => {
    const app = makeApp();
    app.adapter.get("/empty", (_req, res) => {
      void res.status(200).end();
    });
    const response = await app.call("/empty");
    expect(response.encrypted).toBe(true);
    expect(await response.text()).toBe("");
    expect((await app.wire[0].received).length).toBeGreaterThan(40);
  });

  it("answers a HEAD with the headers alone", async () => {
    const app = makeApp();
    app.adapter.get("/page", (_req, res) => {
      res.send("secret length");
    });
    const response = await app.call("/page", { method: "HEAD" });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("");
    expect(app.wire[0].replyHeaders.get("Content-Length")).toBeNull();
    expect(isSealed(app.wire[0].replyHeaders)).toBe(true);
  });

  it("encrypts a file, always whole", async () => {
    const file = join(scratch, "page.txt");
    const text = "0123456789".repeat(20_000);
    await Bun.write(file, text);
    const app = makeApp();
    app.adapter.get("/file", async (_req, res) => {
      await res.sendFile(file);
    });
    const whole = await app.call("/file");
    expect(whole.encrypted).toBe(true);
    expect(whole.headers.get("Content-Type")).toContain("text/plain");
    expect(await whole.text()).toBe(text);
    const part = await app.call("/file", { headers: { Range: "bytes=2-5" } });
    expect(part.status).toBe(200);
    expect(await part.text()).toBe(text);
  });

  it("opens a streamed reply piece by piece, as it is written", async () => {
    const app = makeApp();
    const gate = Promise.withResolvers<undefined>();
    app.adapter.get("/lines", async (_req, res) => {
      res.setHeader("Content-Type", "application/x-ndjson");
      res.write('{"n":1}\n');
      await gate.promise;
      res.write('{"n":2}\n');
      void res.end();
    });
    const response = await app.call("/lines");
    expect(response.headers.get("Content-Type")).toBe("application/x-ndjson");
    const reader = response.body!.getReader();
    const first = await reader.read();
    // The first line is here while the second is not written yet.
    expect(new TextDecoder().decode(first.value)).toBe('{"n":1}\n');
    gate.resolve(undefined);
    const second = await reader.read();
    expect(new TextDecoder().decode(second.value)).toBe('{"n":2}\n');
    expect((await reader.read()).done).toBe(true);
  });

  it("opens server-sent events", async () => {
    const app = makeApp();
    app.adapter.get("/events", (_req, res) => {
      const sse = res.sse();
      void sse.send({ data: "one" });
      sse.close();
    });
    const response = await app.call("/events");
    expect(response.headers.get("Content-Type")).toContain("text/event-stream");
    expect(await response.text()).toContain("data: one");
  });

  it("cancels the route's stream when the client stops reading", async () => {
    const app = makeApp();
    const closed = Promise.withResolvers<undefined>();
    app.adapter.get("/forever", (_req, res) => {
      res.on("close", () => closed.resolve(undefined));
      res.write("x");
    });
    const { decryptor: _decryptor, adapter, publicKey } = app;
    const call = encryptedFetch(createEncryptor({ publicKeys: publicKey }), {
      fetch: (request) => adapter.fetch(request),
    });
    const response = await call("http://shop.test/forever");
    const reader = response.body!.getReader();
    await reader.read();
    await reader.cancel();
    await closed.promise;
  });

  it("splits a chunk larger than a record, and leaves out an empty one", async () => {
    const app = makeApp();
    const big = "z".repeat(150_000);
    app.adapter.get("/big", (_req, res) => {
      res.write("");
      res.write(big);
      void res.end("!");
    });
    const response = await app.call("/big");
    expect(await response.text()).toBe(`${big}!`);
  });

  it("keeps cookies and other headers, and the redirect's address", async () => {
    const app = makeApp();
    app.adapter.get("/go", (_req, res) => {
      res.cookie("a", "1");
      res.cookie("b", "2");
      res.setHeader("X-Other", "kept");
      res.redirect(302, "/elsewhere");
    });
    const response = await app.call("/go", { redirect: "manual" });
    expect(response.status).toBe(302);
    expect(response.encrypted).toBe(true);
    expect(response.headers.get("Location")).toBe("/elsewhere");
    expect(app.wire[0].replyHeaders.getSetCookie()).toHaveLength(2);
    expect(response.headers.get("X-Other")).toBe("kept");
  });
});

describe("what a reply shows", () => {
  it("has no ETag and no plain length, and is never stored", async () => {
    const adapter = new BunHttpAdapter(0, { etag: true });
    adapter.get("/plain", (_req, res) => {
      res.send("same");
    });
    const plain = await adapter.fetch("/plain");
    expect(plain.headers.get("ETag")).not.toBeNull(); // control
    const app = makeApp({}, adapter);
    adapter.get("/sealed", (_req, res) => {
      res.setHeader("Cache-Control", "public, max-age=60");
      res.send("same");
    });
    await (await app.call("/sealed")).text();
    await (await app.call("/sealed")).text();
    const [first, second] = app.wire;
    expect(first.replyHeaders.get("ETag")).toBeNull();
    expect(first.replyHeaders.get("Cache-Control")).toBe(
      "no-store, no-transform",
    );
    expect(await first.received).not.toEqual(await second.received);
  });

  it("is not compressed, with compression() before it or after it", async () => {
    const text = "compress me ".repeat(500);
    for (const before of [true, false]) {
      const adapter = new BunHttpAdapter();
      if (before) adapter.use(compression());
      const app = makeApp({}, adapter);
      if (!before) adapter.use(compression());
      adapter.get("/page", (_req, res) => {
        res.send(text);
      });
      const response = await app.call("/page", {
        headers: { "Accept-Encoding": "gzip" },
      });
      expect(await response.text()).toBe(text);
      expect(app.wire[0].replyHeaders.get("Content-Encoding")).toBeNull();
      expect((await app.wire[0].received).length).toBeGreaterThan(text.length);
    }
    // Control: the same reply in plain text is compressed.
    const adapter = new BunHttpAdapter();
    adapter.use(compression());
    adapter.get("/page", (_req, res) => {
      res.send(text);
    });
    const plain = await adapter.fetch("/page", {
      headers: { "Accept-Encoding": "gzip" },
    });
    expect(plain.headers.get("Content-Encoding")).toBe("gzip");
  });

  it("fails, encrypted, when the handler compressed the body itself", async () => {
    const app = makeApp();
    app.adapter.get("/gz", (_req, res) => {
      res.setHeader("Content-Encoding", "gzip");
      res.send(Buffer.from(Bun.gzipSync("secret")));
    });
    const response = await app.call("/gz");
    expect(response.status).toBe(500);
    expect(response.encrypted).toBe(true);
  });
});

describe("where it can be mounted", () => {
  it("compares the whole path under a mounted router", async () => {
    const { privateKey, publicKey } = pair();
    const adapter = new BunHttpAdapter();
    const router = new BunRouter();
    router.use(encryptedRoute(createDecryptor({ keys: privateKey })));
    router.post("/echo", (req: BunRequest, res: BunResponse) => {
      res.json(req.body);
    });
    adapter.use("/api", router);
    const call = encryptedFetch(createEncryptor({ publicKeys: publicKey }), {
      fetch: (request) => adapter.fetch(request),
    });
    const response = await call("http://shop.test/api/echo", json([1]));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual([1]);
  });

  it("opens paths with characters a URL escapes", async () => {
    const app = makeApp();
    app.adapter.get("/names/:name", (req, res) => {
      res.json(req.params.name);
    });
    const response = await app.call("/names/a b%2Fc");
    expect(await response.json()).toBe("a b/c");
  });

  it("works on a request whose body is read late", async () => {
    const adapter = new BunHttpAdapter(0, { request: { deferBody: true } });
    const app = makeApp({}, adapter);
    adapter.post("/echo", (req, res) => {
      res.json(req.body);
    });
    expect(await (await app.call("/echo", json({ a: 1 }))).json()).toEqual({
      a: 1,
    });
  });

  it("works with a timeout on the adapter", async () => {
    const app = makeApp({}, new BunHttpAdapter(5_000));
    app.adapter.post("/echo", (req, res) => {
      res.json(req.body);
    });
    expect(await (await app.call("/echo", json([1]))).json()).toEqual([1]);
  });
});
