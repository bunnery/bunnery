import type { BunRequest } from "../lib/BunRequest";
import { Buffer } from "node:buffer";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "bun:test";
import {
  BunHttpAdapter,
  BunRouter,
  PayloadTooLargeError,
  requestParsing,
  validate,
  webRequestSource,
} from "../lib";
import { makeRequest } from "./helpers";
import { z } from "zod";

/**
 * `req.replaceBody(bytes, contentType)`: other bytes in the place of the body
 * received, parsed as if they had been sent.
 */

const utf8 = (text: string) => new TextEncoder().encode(text);
const ENVELOPE = "application/vnd.example.envelope";

/** A request whose received body is an envelope nothing parses. */
const enveloped = (options?: object): Promise<BunRequest> =>
  makeRequest({
    url: "http://localhost/orders?x=1",
    method: "POST",
    headers: { "content-type": ENVELOPE, "x-kept": "yes" },
    body: "sealed",
    options: { parseBody: true, ...options },
  });

/** A multipart body with one field and one file, and its content type. */
async function upload(): Promise<{ bytes: Uint8Array; type: string }> {
  const form = new FormData();
  form.append("title", "holiday");
  form.append("photo", new File(["pixels"], "a.txt", { type: "text/plain" }));
  const response = new Response(form);
  // Before the body: Bun 1.4.2 no longer knows the type after it.
  const type = response.headers.get("content-type") ?? "";
  return { bytes: await response.bytes(), type };
}

describe("req.replaceBody(): parsing", () => {
  it("leaves the received body a raw Buffer until it is replaced (control)", async () => {
    const req = await enveloped();
    expect(req.body).toBeInstanceOf(Buffer);
  });

  it.each<[string, string | undefined, string, unknown]>([
    ["JSON", "application/json", '{"a":1}', { a: 1 }],
    ["a +json type", "application/ld+json", '{"a":1}', { a: 1 }],
    [
      "a form",
      "application/x-www-form-urlencoded",
      "a=1&b=2",
      { a: "1", b: "2" },
    ],
    ["text", "text/plain", "hello", "hello"],
    ["XML", "application/xml", "<a><b>1</b></a>", { a: { b: 1 } }],
    ["an undeclared type", undefined, '{"a":1}', { a: 1 }],
  ])("parses %s", async (_name, type, text, expected) => {
    const req = await enveloped();
    await req.replaceBody(utf8(text), type);
    expect(req.body).toEqual(expected as never);
    expect(req.buffer?.toString()).toBe(text);
    expect(req.isBodyParsed).toBe(true);
    expect(req.complete).toBe(true);
  });

  it("keeps an unknown type a Buffer", async () => {
    const req = await enveloped();
    await req.replaceBody(utf8("bytes"), "image/png");
    expect(req.body).toEqual(Buffer.from("bytes") as never);
  });

  it("takes an ArrayBuffer, and a view into a larger one", async () => {
    const req = await enveloped();
    await req.replaceBody(
      utf8('{"a":1}').buffer as ArrayBuffer,
      "application/json",
    );
    expect(req.body).toEqual({ a: 1 } as never);
    const view = utf8('xx{"a":2}yy').subarray(2, 9);
    await req.replaceBody(view, "application/json");
    expect(req.body).toEqual({ a: 2 } as never);
  });

  it("parses a multipart body, its fields and its files", async () => {
    const { bytes, type } = await upload();
    const req = await enveloped();
    await req.replaceBody(bytes, type);
    const { fields, files } = await req.getMultiParts({});
    expect(fields).toEqual({ title: "holiday" });
    expect([...files.keys()].map((file) => file.filename)).toEqual(["a.txt"]);
  });

  it("forgets a multipart body it replaces", async () => {
    const { bytes, type } = await upload();
    const req = await enveloped();
    await req.replaceBody(bytes, type);
    await req.replaceBody(utf8('{"a":1}'), "application/json");
    expect((await req.getMultiParts({})).files.size).toBe(0);
    expect(req.body).toEqual({ a: 1 } as never);
  });

  it("answers an empty body as a received empty one", async () => {
    const req = await enveloped();
    await req.replaceBody(new Uint8Array(), "application/json");
    expect(req.body).toEqual({} as never);
    await req.replaceBody(new Uint8Array(), undefined);
    expect(req.body).toBeUndefined();
  });

  it("parses nothing with parseBody off, and keeps the bytes", async () => {
    const req = await enveloped({ parseBody: false });
    await req.replaceBody(utf8('{"a":1}'), "application/json");
    expect(req.body).toBeUndefined();
    expect(req.buffer?.toString()).toBe('{"a":1}');
    await req.parseBodyWithOptions(true);
    expect(req.body).toEqual({ a: 1 } as never);
  });
});

describe("req.replaceBody(): headers and the web Request", () => {
  it("describes the new body, and keeps every other header", async () => {
    const req = await makeRequest({
      method: "POST",
      headers: {
        "content-type": ENVELOPE,
        "content-encoding": "gzip",
        "x-kept": "yes",
      },
      body: gzipSync("sealed"),
    });
    expect(req.headers["content-type"]).toBe(ENVELOPE);
    await req.replaceBody(utf8('{"a":1}'), "application/json");
    expect(req.headers).toMatchObject({
      "content-type": "application/json",
      "content-length": "7",
      "x-kept": "yes",
    });
    expect(req.getHeader("content-encoding")).toBeNull();
    expect(req.is("json")).toBe("json");
  });

  it("removes the Content-Type when there is none", async () => {
    const req = await enveloped();
    await req.replaceBody(utf8("x"));
    expect(req.getHeader("content-type")).toBeNull();
  });

  it("answers webRequest() with the new body, whatever was read before", async () => {
    for (const options of [
      { parseBody: true },
      { parseBody: false },
      { parseBody: true, deferBody: true },
      { parseBody: true, retainBuffer: false },
    ]) {
      const req = await enveloped(options);
      await req.replaceBody(utf8('{"a":1}'), "application/json");
      const request = req.webRequest();
      expect(webRequestSource(request)).toBe("retained");
      expect(request.url).toBe("http://localhost/orders?x=1");
      expect(request.headers.get("content-type")).toBe("application/json");
      expect(await request.json()).toEqual({ a: 1 });
    }
  });

  it("gives a request that came without a body one", async () => {
    const req = await makeRequest({
      method: "POST",
      options: { parseBody: true },
    });
    await req.replaceBody(utf8('{"a":1}'), "application/json");
    expect(req.body).toEqual({ a: 1 } as never);
    expect(await req.webRequest().json()).toEqual({ a: 1 });
  });

  it("replaces rawBody only when it is kept", async () => {
    const req = await enveloped();
    await req.replaceBody(utf8("a"), "text/plain");
    expect(req.rawBody).toBeUndefined();
    req.rawBody = Buffer.from("sealed");
    await req.replaceBody(utf8("b"), "text/plain");
    expect(req.rawBody?.toString()).toBe("b");
  });

  it("emits the new body to a listener added after it", async () => {
    const req = await enveloped();
    await req.replaceBody(utf8("new"), "text/plain");
    const { promise, resolve } = Promise.withResolvers<string>();
    let text = "";
    req.on("data", (chunk: Buffer) => {
      text += chunk.toString();
    });
    req.on("end", () => resolve(text));
    expect(await promise).toBe("new");
  });
});

describe("req.replaceBody(): refusals", () => {
  it("holds the new body to the cap of its own type", async () => {
    const parseBody = {
      maxContentLength: 100,
      contentTypes: { json: { maxContentLength: 8 }, text: {} },
    };
    const req = await enveloped({ parseBody });
    await req.replaceBody(utf8('{"a":12}'), "application/json");
    expect(req.isPayloadTooLarge).toBe(false);
    const failure = await req
      .replaceBody(utf8('{"a":123}'), "application/json")
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(PayloadTooLargeError);
    expect(req.payloadTooLarge).toEqual({ limit: 8, length: 9 });
    expect(req.body).toBeUndefined();
    // The same bytes under a type with a larger cap.
    await req.replaceBody(utf8('{"a":123}'), "text/plain");
    expect(req.body).toBe('{"a":123}' as never);
    expect(req.isPayloadTooLarge).toBe(false);
  });

  it("rejects for JSON that does not parse, and keeps no error of it", async () => {
    const req = await enveloped();
    const failure = await req
      .replaceBody(utf8('{"a":'), "application/json")
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(SyntaxError);
    expect(failure).toMatchObject({ status: 400, type: "entity.parse.failed" });
    expect(req.bodyDecodingError).toBeUndefined();
    expect(req.body).toBeUndefined();
  });

  it("does not quote the body in an error, in a later parse either", async () => {
    const secret = "marker-4242";
    const parses: [string, (req: BunRequest) => Promise<unknown>][] = [
      ["parseBody()", (req) => req.parseBody(true)],
      ["parseBodyWithOptions()", (req) => req.parseBodyWithOptions(true)],
      ["requestParsing()", (req) => req.applyParseBodyOptions(true)],
      [
        "a body parser",
        (req) => {
          req.setParseBodyOptions({ contentTypes: { json: {} } });
          return req.handleBodyParsing(false, {}, "json");
        },
      ],
    ];
    for (const text of [`${secret} no`, `{"a":"${secret}" ${secret}`, "  "]) {
      const body = utf8(text);
      for (const [name, parse] of parses) {
        const req = await enveloped({ parseBody: false });
        await req.replaceBody(body, "application/json");
        const failure = await parse(req).catch((error: unknown) => error);
        expect([name, (failure as Error).message]).toEqual([
          name,
          "The body is not valid JSON (the reason is left out: it may quote the body)",
        ]);
        expect(failure).toBeInstanceOf(SyntaxError);
        expect(failure).toMatchObject({ status: 400 });
        for (const error of [failure, req.bodyDecodingError])
          expect(
            Bun.inspect(error) + JSON.stringify(Object.entries(error as Error)),
          ).not.toContain(secret);
      }
      // Control: an error about a received body quotes it.
      const received = await makeRequest({
        method: "POST",
        headers: { "content-type": "application/json" },
        body: text,
        options: { parseBody: true },
      });
      expect(received.bodyDecodingError).toMatchObject({ body: text });
    }
  });
});

describe("req.replaceBody(): in a pipeline", () => {
  const schema = z.object({ n: z.number() });

  /** Serves a middleware that opens an envelope, then a validated route. */
  const app = (options?: object) => {
    const adapter = new BunHttpAdapter(0, options);
    adapter.post(
      "/n",
      async (req: BunRequest, _res: unknown, next: () => void) => {
        await req.ready();
        const sealed = req.buffer!.toString("latin1");
        await req.replaceBody(
          Buffer.from(sealed.split("").reverse().join(""), "latin1"),
          "application/json",
        );
        next();
      },
      validate({ body: schema }),
      (req, res) => {
        res.json({ doubled: req.body.n * 2 });
      },
    );
    return adapter;
  };
  const send = (text: string) => ({
    method: "POST",
    headers: { "content-type": ENVELOPE },
    body: text.split("").reverse().join(""),
  });

  it("validates and handles the new body, deferred or not", async () => {
    for (const options of [{}, { requestOpts: { deferBody: true } }]) {
      const adapter = app(options);
      const good = await adapter.fetch("/n", send('{"n":21}'));
      expect(await good.json()).toEqual({ doubled: 42 });
      const bad = await adapter.fetch("/n", send('{"n":"x"}'));
      expect(bad.status).toBe(400);
      const broken = await adapter.fetch("/n", send('{"n":'));
      expect(broken.status).toBe(400);
    }
  });

  it("is checked again by requestParsing() after it", async () => {
    const router = new BunRouter();
    router.post(
      "/n",
      (async (req: BunRequest, _res: unknown, next: () => void) => {
        await req.replaceBody(utf8('{"n":1234567}'), "application/json");
        next();
      }) as never,
      requestParsing({ parseBody: { maxContentLength: 4 } }),
      ((_req: BunRequest, res: { send: (text: string) => void }) => {
        res.send("ran");
      }) as never,
    );
    const failure = await router.fetch("/n", send("{}")).then(
      (response) => response.status,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(PayloadTooLargeError);
  });
});
