/**
 * A body that is an async iterable, a generator or a Node `Readable` is read
 * only as fast as its client reads, and let go when the client leaves.
 *
 * Every source here refuses to be read past {@link LIMIT}, so a body that is
 * pulled without end fails its test at once instead of taking the memory.
 */
import { describe, expect, it } from "bun:test";
import { Buffer } from "node:buffer";
import { randomBytes } from "node:crypto";
import { connect } from "node:net";
import { Readable } from "node:stream";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";
import { compression } from "../lib/compression";
import type { BunResponseBody } from "../lib/BunResponse";
import { waitUntil } from "../lib/utils/native";

/** Reads past which a source gives up: far more than any buffer takes. */
const LIMIT = 1_000;

/** Reads a client that stopped reading may leave behind, of 64 KiB each. */
const AHEAD = 500;

/** An endless source, and what became of it. */
class Source {
  /** How many chunks it was asked for. */
  reads = 0;
  /** Whether it was told that its reader left. */
  closed = false;
  readonly #chunk: Buffer;

  constructor(size = 1024) {
    // Random, so its compressed form is not a thousandth of it.
    this.#chunk = randomBytes(size);
  }

  #read(): Buffer {
    if (++this.reads > LIMIT) {
      throw new Error(`read ${this.reads} times with no reader asking`);
    }
    return this.#chunk;
  }

  async *generator(): AsyncGenerator<Buffer> {
    try {
      while (true) {
        yield this.#read();
      }
    } finally {
      this.closed = true;
    }
  }

  readable(): Readable {
    return new Readable({
      read: () => undefined,
      destroy: (error, done) => {
        this.closed = true;
        done(error);
      },
    });
  }

  /** Every kind of body made of it. */
  kinds(): Record<string, () => BunResponseBody> {
    return {
      "an async generator": () => this.generator(),
      "an `async function*`": () => {
        const chunks = this.generator();
        return async function* () {
          yield* chunks;
        };
      },
      "an async iterable": () => ({
        [Symbol.asyncIterator]: () => this.generator(),
      }),
      "a Node `Readable`": () => {
        const source = this.readable();
        source._read = () => {
          try {
            source.push(this.#read());
          } catch (error) {
            source.destroy(error as Error);
          }
        };
        return source;
      },
    };
  }
}

const KINDS = Object.keys(new Source().kinds());

/** An adapter whose `/` sends the body `make` builds. */
function sends(make: () => BunResponseBody): BunHttpAdapter {
  const app = new BunHttpAdapter();
  app.get("/", (_req, res) => res.send(make()));
  return app;
}

/** `app` listening on a free port, run through `use`, then closed. */
async function served(
  app: BunHttpAdapter,
  use: (port: number) => Promise<void>,
): Promise<void> {
  await app.listen(0);
  try {
    await use(app.getBunServer()!.port!);
  } finally {
    await app.close();
  }
}

describe.each(KINDS)("%s, endless", (kind) => {
  it("is read one chunk at a time through fetch(), and let go on a cancel", async () => {
    const source = new Source();
    const response = await sends(() => source.kinds()[kind]()).fetch("/");
    const reader = response.body!.getReader();
    await reader.read();
    await Bun.sleep(50);
    const ahead = source.reads;
    await reader.cancel();
    await Bun.sleep(50);
    // A `Readable` fills its own buffer, and Bun's on the way.
    expect(ahead).toBeLessThan(AHEAD);
    expect(source.reads).toBeLessThan(AHEAD);
    expect(source.closed).toBe(true);
  });

  it("is read no faster than its compressed form is", async () => {
    const source = new Source(65_536);
    const app = new BunHttpAdapter();
    app.use(compression({ filter: () => true }));
    app.get("/", (_req, res) => {
      res.type("text/plain");
      return res.send(source.kinds()[kind]());
    });
    const response = await app.fetch("/", {
      headers: { "accept-encoding": "gzip" },
    });
    expect(response.headers.get("content-encoding")).toBe("gzip");
    const reader = response.body!.getReader();
    await reader.read();
    await Bun.sleep(50);
    expect(source.reads).toBeLessThan(AHEAD);
    await reader.cancel();
    expect(
      await waitUntil(
        () => source.closed,
        (closed) => closed,
      ),
    ).toBe(true);
    expect(source.reads).toBeLessThan(AHEAD);
  });

  it("waits for a served client that stops reading, and is let go when it leaves", async () => {
    const source = new Source(65_536);
    const app = sends(() => source.kinds()[kind]());
    await served(app, async (port) => {
      const socket = connect(port, "127.0.0.1");
      socket.on("error", () => undefined);
      socket.write("GET / HTTP/1.1\r\nhost: x\r\n\r\n");
      await new Promise((resolve) => socket.once("data", resolve));
      socket.pause();
      await Bun.sleep(150);
      const stalled = source.reads;
      await Bun.sleep(150);
      expect(source.reads).toBe(stalled);
      expect(stalled).toBeLessThan(AHEAD);
      socket.destroy();
      expect(
        await waitUntil(
          () => source.closed,
          (closed) => closed,
        ),
      ).toBe(true);
    });
  });
});

/** What a raw client of `port` receives: the head, the body, and how it ended. */
function receive(port: number): Promise<{ text: string; reset: boolean }> {
  return new Promise((resolve) => {
    let text = "";
    let reset = false;
    const socket = connect(port, "127.0.0.1");
    socket.on("data", (data) => (text += data.toString("latin1")));
    socket.on("error", () => (reset = true));
    socket.on("close", () => resolve({ text, reset }));
    socket.write("GET / HTTP/1.1\r\nhost: x\r\nconnection: close\r\n\r\n");
  });
}

describe("an iterable body", () => {
  it("sends every chunk in order, leaving out null and undefined", async () => {
    const app = sends(async function* () {
      yield "a";
      yield null as unknown as string;
      yield Buffer.from("b");
      yield undefined as unknown as string;
      await Bun.sleep(1);
      yield new Uint8Array([99]);
    });
    expect(await (await app.fetch("/")).text()).toBe("abc");
    await served(app, async (port) => {
      expect(await (await fetch(`http://127.0.0.1:${port}/`)).text()).toBe(
        "abc",
      );
    });
  });

  it("gives a reader bytes, whatever kind of chunk it yields", async () => {
    const response = await sends(async function* () {
      yield "é";
      yield Buffer.from("b");
      yield new DataView(new TextEncoder().encode("xcx").buffer, 1, 1);
      yield new TextEncoder().encode("d").buffer;
    }).fetch("/");
    const chunks = await Bun.readableStreamToArray(response.body!);
    expect(chunks.every((chunk) => chunk instanceof Uint8Array)).toBe(true);
    expect(Buffer.concat(chunks).toString()).toBe("ébcd");
  });

  it("sends an empty body for one that yields nothing", async () => {
    const response = await sends(() => Readable.from([])).fetch("/");
    expect([response.status, await response.text()]).toEqual([200, ""]);
  });

  it("sends its headers before its first chunk is there", async () => {
    const gate = Promise.withResolvers<void>();
    const app = sends(async function* () {
      yield "first";
      await gate.promise;
      yield " last";
    });
    await served(app, async (port) => {
      const response = await fetch(`http://127.0.0.1:${port}/`);
      expect(response.status).toBe(200);
      gate.resolve();
      expect(await response.text()).toBe("first last");
    });
  });

  it("that fails cuts the body off: what was sent never looks complete", async () => {
    const failure = new Error("mid-stream");
    const app = sends(async function* () {
      yield "first";
      throw failure;
    });
    expect(
      await (await app.fetch("/")).text().catch((error: unknown) => error),
    ).toBe(failure);
    await served(app, async (port) => {
      const { text, reset } = await receive(port);
      // Chunked and never ended, so a client knows; or reset outright.
      expect(reset || !/content-length|\r\n0\r\n\r\n/i.test(text)).toBe(true);
    });
  });

  it("runs in the async context it was sent in", async () => {
    const { AsyncLocalStorage } = await import("node:async_hooks");
    const context = new AsyncLocalStorage<string>();
    const app = new BunHttpAdapter();
    app.get("/", (_req, res) =>
      context.run("mine", () =>
        res.send(async function* () {
          yield `${context.getStore()} `;
          await Bun.sleep(1);
          yield String(context.getStore());
        }),
      ),
    );
    await served(app, async (port) => {
      expect(await (await fetch(`http://127.0.0.1:${port}/`)).text()).toBe(
        "mine mine",
      );
    });
  });
});
