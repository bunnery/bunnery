/**
 * The bodies of encrypted replies: every kind of chunk a stream may be made
 * of arrives as it does in plain text, one that is none of them is an error,
 * and a stream that is not sent is let go of.
 */
import { Buffer } from "node:buffer";
import { createReadStream, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { BunHttpAdapter } from "@bunnery/common";
import { afterAll, describe, expect, it } from "bun:test";
import { createEncryptor, encryptedFetch } from "../lib";
import { MEDIA_TYPE, RECORD_BYTES } from "../lib/format";
import { makeApp } from "./httpHelpers";

const folder = mkdtempSync(join(tmpdir(), "bunnery-encryption-bodies-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

/** A stream of these chunks, a moment apart. */
const streamOf = (...chunks: unknown[]): ReadableStream =>
  new ReadableStream({
    async start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(chunk);
        await Bun.sleep(1);
      }
      controller.close();
    },
  });

/** Waits until `check` holds, for at most two seconds; whether it did. */
async function soon(check: () => boolean): Promise<boolean> {
  const until = performance.now() + 2000;
  while (!check() && performance.now() < until) await Bun.sleep(5);
  return check();
}

describe("a streamed reply", () => {
  const bytes = (text: string) =>
    new Uint8Array(new TextEncoder().encode(text));
  const large = new Uint8Array(2 * RECORD_BYTES + 10).fill(65);

  it("may be made of text, buffers and views of them", async () => {
    const file = join(folder, "file.txt");
    writeFileSync(file, "a file");
    const inside = bytes("<hello>").buffer;
    const app = makeApp();
    const plain = new BunHttpAdapter();
    const bodies: Record<string, () => unknown> = {
      "/text": () => streamOf("hél", "", "lo"),
      "/buffers": () => streamOf(bytes("hel").buffer, bytes("lo").buffer),
      "/a view": () => streamOf(new DataView(inside, 1, 5)),
      "/wider numbers": () => streamOf(new Uint16Array(large.buffer)),
      "/a Buffer": () => streamOf(Buffer.from("hello")),
      "/a Readable": () => Readable.from(["hel", "lo"]),
      "/a generator": () =>
        (async function* () {
          yield "hel";
          yield bytes("lo");
        })(),
      "/a Response": () => new Response(streamOf("hel", "lo")),
      "/a file": () => Bun.file(file),
    };
    for (const adapter of [app.adapter, plain])
      for (const [path, body] of Object.entries(bodies))
        adapter.get(path.replaceAll(" ", "-"), (_req, res) => {
          res.send(body() as never);
        });
    for (const name of Object.keys(bodies)) {
      const path = name.replaceAll(" ", "-");
      const sealed = await app.call(path);
      const expected = await (await plain.fetch(path)).text();
      expect([name, sealed.encrypted, await sealed.text()]).toEqual([
        name,
        true,
        expected,
      ]);
      expect(expected.length).toBeGreaterThan(0);
    }
  });

  it("fails with a chunk that is neither, and what writes it stops", async () => {
    const app = makeApp();
    // Not `app.call`, which keeps a copy of each reply that fails as well.
    const call = encryptedFetch(
      createEncryptor({ publicKeys: app.publicKey }),
      { fetch: async (request) => app.adapter.fetch(request) },
    );
    for (const [index, chunk] of [1, { a: 1 }, null, new Blob([])].entries()) {
      let cancelled: unknown;
      app.adapter.get(`/${index}`, (_req, res) => {
        res.send(
          new ReadableStream({
            async start(controller) {
              controller.enqueue("first");
              await Bun.sleep(1);
              controller.enqueue(chunk);
            },
            cancel(reason) {
              cancelled = reason;
            },
          }),
        );
      });
      const response = await call(`http://shop.test/${index}`);
      const failure = await Promise.race([
        response.text().catch((error: unknown) => error),
        Bun.sleep(2000).then(() => "still waiting"),
      ]);
      expect(failure).toBeInstanceOf(Error);
      expect(cancelled).toEqual(
        new TypeError("A chunk of an encrypted reply must be text or bytes"),
      );
    }
  });
});

describe("a stream that is not sent", () => {
  it("stops, for a HEAD, a status without a body and a Content-Encoding", async () => {
    const app = makeApp();
    const opened: string[] = [];
    const closed: string[] = [];
    const { adapter } = app;
    const KINDS = ["write", "sse", "stream"] as const;
    for (const kind of KINDS)
      adapter.get(`/${kind}/:status/:encoding`, (req, res) => {
        const { encoding } = req.params;
        const name = `${kind} ${req.method} ${req.params.status} ${encoding}`;
        opened.push(name);
        const done = (): void => void closed.push(name);
        res.status(Number(req.params.status));
        if (encoding !== "none") res.set("Content-Encoding", encoding);
        if (kind === "sse") {
          res.sse().onClose(done);
        } else if (kind === "stream") {
          const timer: { id?: ReturnType<typeof setInterval> } = {};
          res.send(
            new ReadableStream({
              start(controller) {
                timer.id = setInterval(() => controller.enqueue("more"), 5);
              },
              cancel() {
                clearInterval(timer.id);
                done();
              },
            }),
          );
        } else {
          const id = setInterval(() => res.write("more"), 5);
          res.on("close", () => {
            clearInterval(id);
            done();
          });
          res.write("first");
        }
      });
    await adapter.listen(0);
    try {
      const base = await adapter.getListenAddress();
      const call = encryptedFetch(
        createEncryptor({ publicKeys: app.publicKey }),
      );
      for (const kind of KINDS)
        for (const [method, status, encoding, expected] of [
          ["HEAD", 200, "none", 200],
          ["GET", 204, "none", 204],
          // write() and sse() open nothing then: nobody was told of a stream.
          ...(kind !== "stream"
            ? []
            : ([["GET", 200, "br", 500]] as [
                string,
                number,
                string,
                number,
              ][])),
        ] as [string, number, string, number][]) {
          const path = `/${kind}/${status}/${encoding}`;
          const response = await call(new URL(path, base), { method });
          await response.arrayBuffer();
          expect([path, response.status, response.encrypted]).toEqual([
            path,
            expected,
            true,
          ]);
        }
      expect(opened).toHaveLength(7);
      await soon(() => closed.length === 7);
      expect(closed.toSorted()).toEqual(opened.toSorted());
    } finally {
      await adapter.close();
    }
  });

  it("closes a file, and what a list of pieces holds, for a HEAD or a client that leaves", async () => {
    const path = join(folder, "large.txt");
    writeFileSync(path, "x".repeat(4_000_000));
    const app = makeApp();
    const files: Readable[] = [];
    let returned = 0;
    let finished = 0;
    app.adapter.get("/file", (_req, res) => {
      files.push(createReadStream(path));
      res.send(files.at(-1)!);
    });
    app.adapter.get("/pieces", (_req, res) => {
      res.send({
        [Symbol.asyncIterator]: () => ({
          next: async () => {
            await Bun.sleep(1);
            return { done: false, value: "more" };
          },
          return: async () => {
            returned++;
            return { done: true, value: undefined };
          },
        }),
      } as AsyncIterable<string>);
    });
    app.adapter.get("/generator", (_req, res) => {
      res.send(
        (async function* () {
          try {
            for (;;) {
              await Bun.sleep(1);
              yield "more";
            }
          } finally {
            finished++;
          }
        })(),
      );
    });
    await app.adapter.listen(0);
    try {
      const base = await app.adapter.getListenAddress();
      const call = encryptedFetch(
        createEncryptor({ publicKeys: app.publicKey }),
      );
      for (const route of ["/file", "/pieces"])
        for (let i = 0; i < 3; i++) {
          const head = await call(new URL(route, base), { method: "HEAD" });
          expect([head.status, head.encrypted]).toEqual([200, true]);
        }
      for (const route of ["/file", "/pieces", "/generator"]) {
        const reply = await call(new URL(route, base));
        const reader = reply.body!.getReader();
        expect((await reader.read()).done).toBe(false);
        await reader.cancel();
      }
      await soon(
        () =>
          files.every((file) => file.destroyed) &&
          returned === 4 &&
          finished === 1,
      );
      expect(files.map((file) => file.destroyed)).toEqual([
        true,
        true,
        true,
        true,
      ]);
      expect([returned, finished]).toEqual([4, 1]);
    } finally {
      await app.adapter.close();
    }
  });

  it("stops for a change of protocol, which is no reply", async () => {
    const app = makeApp();
    let cancelled = false;
    app.adapter.get("/", (_req, res) => {
      res.status(101).send(
        new ReadableStream({
          cancel() {
            cancelled = true;
          },
        }),
      );
    });
    await expect(app.call("/")).rejects.toThrow("not encrypted");
    expect(await soon(() => cancelled)).toBe(true);
  });

  it("is an encrypted error when write() would send it compressed", async () => {
    const app = makeApp();
    app.adapter.get("/file", (_req, res) => {
      res.set("Content-Encoding", "br");
      res.write("compressed");
      void res.end();
    });
    app.adapter.get("/open", (_req, res) => {
      res.write("not ");
      void res.end("compressed");
    });
    const response = await Promise.race([
      app.call("/file"),
      Bun.sleep(2000).then(() => undefined),
    ]);
    expect([response?.status, response?.encrypted]).toEqual([500, true]);
    expect(app.wire[0].replyHeaders.get("Content-Type")).toBe(MEDIA_TYPE);
    expect(app.wire[0].replyHeaders.get("Content-Encoding")).toBeNull();
    expect(await (await app.call("/open")).text()).toBe("not compressed"); // control
  });
});
