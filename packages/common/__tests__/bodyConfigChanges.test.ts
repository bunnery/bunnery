/**
 * The options that decide how a body is read are resolved once and reused, so
 * a server pays for them once and not on every request. An app may still
 * change its options object in place; the next request must see the change.
 * Every case sends a request first, so that the options are already resolved,
 * then changes one field and sends the same request again.
 */
import type { JsonReviver } from "../lib/utils/native";
import type {
  ContentParserType,
  ParseBodyConfig,
  ParseBodyContentTypeConfig,
} from "../lib/BunRequest";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";

/** A body of each kind, and the `Content-Type` that names it. */
const BODIES: Record<ContentParserType, { type: string; body: string }> = {
  json: { type: "application/json", body: '{"a":"12345678"}' },
  urlencoded: { type: "application/x-www-form-urlencoded", body: "a=12345678" },
  xml: { type: "application/xml", body: "<a>12345678</a>" },
  multipart: {
    type: "multipart/form-data; boundary=X",
    body: '--X\r\nContent-Disposition: form-data; name="a"\r\n\r\n1\r\n--X--\r\n',
  },
  text: { type: "text/plain", body: "12345678" },
  raw: { type: "application/octet-stream", body: "12345678" },
};
const KINDS = Object.keys(BODIES) as ContentParserType[];

/** What the handler saw: the body, whether its bytes were kept, the status. */
interface Seen {
  status: number;
  body: unknown;
  kept: boolean;
}

/** A served app whose `parseBody` options are the object `options`. */
class App {
  readonly adapter: BunHttpAdapter;
  constructor(readonly options: ParseBodyConfig) {
    this.adapter = new BunHttpAdapter(0, {
      request: { parseBody: options, retainBuffer: false },
    });
    this.adapter.post("/", (req, res) => {
      res.json({ body: req.body as unknown, kept: Boolean(req.buffer) });
    });
  }

  async send(
    kind: ContentParserType,
    init: { body?: RequestInit["body"]; headers?: Record<string, string> } = {},
  ): Promise<Seen> {
    const { type, body } = BODIES[kind];
    const response = await fetch(this.adapter.url!, {
      method: "POST",
      body: init.body ?? body,
      headers: { "content-type": type, ...init.headers },
    });
    const text = await response.text();
    return response.status === 200
      ? { status: 200, ...(JSON.parse(text) as Omit<Seen, "status">) }
      : { status: response.status, body: undefined, kept: false };
  }
}

/** Serves an app over `options` for the length of `use`. */
async function withApp(
  options: ParseBodyConfig,
  use: (app: App) => Promise<void>,
): Promise<void> {
  const app = new App(options);
  await app.adapter.listen(0);
  try {
    await use(app);
  } finally {
    await app.adapter.close();
  }
}

describe("body options changed in place reach the next request", () => {
  it.each(KINDS)("a cap on %s", async (kind) => {
    const entry: ParseBodyContentTypeConfig = {};
    await withApp({ contentTypes: { [kind]: entry } }, async (app) => {
      expect((await app.send(kind)).status).toBe(200);
      entry.maxContentLength = 4;
      expect((await app.send(kind)).status).toBe(413);
      entry.maxContentLength = 4096;
      expect((await app.send(kind)).status).toBe(200);
    });
  });

  it.each(KINDS)("keeping the bytes of %s", async (kind) => {
    const entry: ParseBodyContentTypeConfig = { retainBuffer: false };
    await withApp({ contentTypes: { [kind]: entry } }, async (app) => {
      const before = await app.send(kind);
      entry.retainBuffer = true;
      const after = await app.send(kind);
      expect(before.status).toBe(200);
      expect(after.kept).toBe(true);
      entry.retainBuffer = false;
      expect(await app.send(kind)).toEqual(before);
    });
  });

  it.each(KINDS)("a kind's whole entry, for %s", async (kind) => {
    const contentTypes: Record<string, unknown> = { [kind]: true };
    await withApp({ contentTypes }, async (app) => {
      expect((await app.send(kind)).status).toBe(200);
      contentTypes[kind] = { maxContentLength: 4 };
      expect((await app.send(kind)).status).toBe(413);
    });
  });

  it("the cap for every kind", async () => {
    const options: ParseBodyConfig = {};
    await withApp(options, async (app) => {
      expect((await app.send("json")).status).toBe(200);
      options.maxContentLength = 4;
      expect((await app.send("json")).status).toBe(413);
    });
  });

  it("decompression turned off, and the encodings allowed", async () => {
    const options: ParseBodyConfig = {};
    const zipped = {
      body: gzipSync(BODIES.json.body),
      headers: { "content-encoding": "gzip" },
    };
    await withApp(options, async (app) => {
      expect((await app.send("json", zipped)).body).toEqual({ a: "12345678" });
      options.inflate = false;
      expect((await app.send("json", zipped)).status).toBe(415);
      options.inflate = true;
      options.encodings = ["br"];
      expect((await app.send("json", zipped)).status).toBe(415);
    });
  });

  it("a reviver and strictness added to the JSON options themselves", async () => {
    // The parser reads this object by reference, so no comparison of the
    // options around it can notice the change.
    const opts: {
      reviver?: JsonReviver;
      strict?: boolean;
    } = {};
    await withApp({ contentTypes: { json: { opts } } }, async (app) => {
      expect((await app.send("json")).body).toEqual({ a: "12345678" });
      opts.reviver = (key, value) => (key === "a" ? "revived" : value);
      expect((await app.send("json")).body).toEqual({ a: "revived" });
      opts.reviver = undefined;
      expect((await app.send("json")).body).toEqual({ a: "12345678" });
      expect((await app.send("json", { body: "7" })).status).toBe(400);
      opts.strict = false;
      expect((await app.send("json", { body: "7" })).body).toBe(7);
    });
  });

  it("options left null are none", async () => {
    const entry = { opts: null } as object;
    await withApp(
      { contentTypes: { json: entry, text: entry } },
      async (app) => {
        for (let i = 0; i < 2; i++) {
          expect((await app.send("json")).body).toEqual({ a: "12345678" });
          expect((await app.send("text")).body).toBe("12345678");
        }
      },
    );
  });

  it("a text encoding added to the text options themselves", async () => {
    const opts: { encoding?: BufferEncoding } = {};
    const latin = { body: new Uint8Array([0xe9]) };
    await withApp({ contentTypes: { text: { opts } } }, async (app) => {
      expect((await app.send("text", latin)).body).toBe("\uFFFD");
      opts.encoding = "latin1";
      expect((await app.send("text", latin)).body).toBe("é");
    });
  });
});

describe("one request's headers never decide for another", () => {
  let app: App;
  beforeAll(async () => {
    app = new App({ maxContentLength: 64 });
    await app.adapter.listen(0);
  });
  afterAll(() => app.adapter.close());

  it("over the cap, encoded and refused, after the same type was accepted", async () => {
    const small = { status: 200, body: { a: "12345678" }, kept: false };
    const big = JSON.stringify({ a: "x".repeat(100) });
    for (let round = 0; round < 2; round++) {
      expect(await app.send("json")).toEqual(small);
      expect((await app.send("json", { body: big })).status).toBe(413);
      const zipped = await app.send("json", {
        body: gzipSync(BODIES.json.body),
        headers: { "content-encoding": "gzip" },
      });
      expect(zipped.body).toEqual({ a: "12345678" });
      const unknown = await app.send("json", {
        headers: { "content-encoding": "nope" },
      });
      expect(unknown.status).toBe(415);
      const charset = await app.send("json", {
        headers: { "content-type": "application/json; charset=nope" },
      });
      expect(charset.status).toBe(415);
    }
  });

  it("a chunked body with no length is still measured", async () => {
    const chunks = (text: string) =>
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(text));
          controller.close();
        },
      });
    expect((await app.send("json")).status).toBe(200);
    const ok = await app.send("json", { body: chunks(BODIES.json.body) });
    expect(ok.body).toEqual({ a: "12345678" });
    const over = JSON.stringify({ a: "x".repeat(100) });
    expect((await app.send("json", { body: chunks(over) })).status).toBe(413);
  });

  it("many made-up types from a client change nothing for a real one", async () => {
    for (let i = 0; i < 600; i++) {
      const headers = { "content-type": `application/json; n=${i}` };
      expect((await app.send("json", { headers })).status).toBe(200);
    }
    const over = JSON.stringify({ a: "x".repeat(100) });
    expect((await app.send("json")).body).toEqual({ a: "12345678" });
    expect((await app.send("json", { body: over })).status).toBe(413);
  });
});
