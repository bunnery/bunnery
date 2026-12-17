/**
 * A body that will not be sent is let go of: what writes it stops, and what it
 * holds is closed. So for a `HEAD`, a 304, a 204, and a response transform
 * that throws. A `res.write()` stream that a transform will not open fails as
 * a `res.send()` does: in the app's error handlers, and not by never
 * answering.
 */
import type { BunRequest, BunResponse } from "../lib/index";
import { createReadStream, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { afterAll, describe, expect, it } from "bun:test";
import { BunHttpAdapter, BunRouter } from "../lib/index";

const folder = mkdtempSync(join(tmpdir(), "bunnery-unread-"));
const file = join(folder, "file.txt");
writeFileSync(file, "x".repeat(200_000));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

/** A stream with no end, and whether what writes it was told to stop. */
function endless() {
  const state = { cancelled: false };
  const stream = new ReadableStream<string>({
    async pull(controller) {
      await Bun.sleep(1);
      controller.enqueue("more ");
    },
    cancel() {
      state.cancelled = true;
    },
  });
  return { state, stream };
}

/** Waits until `check` holds, for at most two seconds; whether it did. */
async function soon(check: () => boolean): Promise<boolean> {
  const until = performance.now() + 2000;
  while (!check() && performance.now() < until) await Bun.sleep(5);
  return check();
}

/** A transform that refuses every response but the error handler's. */
const refusing = {
  transform(response: Response): Response {
    if (response.status === 500) return response;
    throw new Error("not this one");
  },
};

describe("a HEAD through fetch()", () => {
  it("stops what writes the body, as a served one does", async () => {
    const app = new BunHttpAdapter();
    const running = new Set<string>();
    const until = (name: string, stop: (done: () => void) => void): void => {
      running.add(name);
      stop(() => running.delete(name));
    };
    app.get("/write", (_req, res) => {
      const timer = setInterval(() => res.write("more"), 5);
      until("/write", (done) =>
        res.on("close", () => {
          clearInterval(timer);
          done();
        }),
      );
      res.write("first");
    });
    app.get("/sse", (_req, res) => {
      const events = res.sse();
      until("/sse", (done) => events.onClose(done));
    });
    const { state, stream } = endless();
    app.get("/stream", (_req, res) => {
      res.send(stream);
    });
    for (const path of ["/write", "/sse", "/stream"]) {
      const response = await app.fetch(path, { method: "HEAD" });
      expect([path, response.status, response.body]).toEqual([path, 200, null]);
    }
    expect(await soon(() => running.size === 0 && state.cancelled)).toBe(true);
  });
});

describe("a HEAD on a route that sends a file stream", () => {
  it("closes the file, served and through fetch()", async () => {
    const app = new BunHttpAdapter();
    const opened: ReturnType<typeof createReadStream>[] = [];
    app.get("/", (_req, res) => {
      opened.push(createReadStream(file));
      res.send(opened.at(-1)!);
    });
    await app.listen(0);
    try {
      const response = await fetch(await app.getListenAddress(), {
        method: "HEAD",
      });
      expect([response.status, await response.text()]).toEqual([200, ""]);
      expect((await app.fetch("/", { method: "HEAD" })).status).toBe(200);
      expect(opened).toHaveLength(2);
      expect(await soon(() => opened.every((stream) => stream.destroyed))).toBe(
        true,
      );
    } finally {
      await app.close();
    }
  });
});

describe("a stream behind a 304 or a 204", () => {
  it("is cancelled, and a file closed", async () => {
    const router = new BunRouter();
    const { state, stream } = endless();
    router.get("/stream", (_req, res) => {
      res.set("ETag", '"1"');
      res.send(stream);
    });
    const opened = createReadStream(file);
    router.get("/file", (_req, res) => {
      res.status(204).send(opened);
    });
    const fresh = await router.fetch("/stream", {
      headers: { "If-None-Match": '"1"' },
    });
    expect([fresh.status, await fresh.text()]).toEqual([304, ""]);
    expect((await router.fetch("/file")).status).toBe(204);
    expect(await soon(() => state.cancelled && opened.destroyed)).toBe(true);
  });

  it("is sent otherwise (control)", async () => {
    const router = new BunRouter();
    const opened = createReadStream(file);
    router.get("/file", (_req, res) => {
      res.set("ETag", '"1"').send(opened);
    });
    expect(await (await router.fetch("/file")).text()).toHaveLength(200_000);
  });
});

describe("a transform that throws", () => {
  it("stops what writes the body it was given", async () => {
    const router = new BunRouter();
    const { state, stream } = endless();
    router.get("/", (_req, res) => {
      res.addResponseTransform(refusing).send(stream);
    });
    await expect(router.fetch("/")).rejects.toThrow("not this one");
    expect(await soon(() => state.cancelled)).toBe(true);
  });

  it("stops it on the way to the client as well, with `errors`", async () => {
    const app = new BunHttpAdapter();
    const { state, stream } = endless();
    app.use((_req, res, next) => {
      res.addResponseTransform(
        {
          transform(response) {
            if (response.status === 503) throw new Error("not this one");
            return response;
          },
        },
        { errors: true },
      );
      next();
    });
    app.get("/", () => {
      throw new Error("down");
    });
    app.setErrorHandler((_error: unknown, _req: BunRequest, res) => {
      res.status(503).send(stream);
    });
    expect((await app.fetch("/")).status).toBe(500);
    expect(await soon(() => state.cancelled)).toBe(true);
  });

  for (const [name, open] of [
    ["write()", (res: BunResponse) => res.write("first")],
    ["flushHeaders()", (res: BunResponse) => res.flushHeaders()],
  ] as const) {
    it(`hands a ${name} to the error handlers, and later writes nowhere`, async () => {
      const rejections: unknown[] = [];
      const onRejection = (reason: unknown): void => {
        rejections.push(reason);
      };
      process.on("unhandledRejection", onRejection);
      const app = new BunHttpAdapter();
      const seen: unknown[] = [];
      const wrote: boolean[] = [];
      app.use((_req, res, next) => {
        res.addResponseTransform(refusing);
        next();
      });
      app.get("/in-the-handler", (_req, res) => {
        res.set("Content-Encoding", "br").set("Content-Type", "text/csv");
        open(res);
        wrote.push(res.write("second"));
        void res.end("last");
      });
      app.get("/later", (_req, res) => {
        setTimeout(() => {
          open(res);
          wrote.push(res.write("second"));
        }, 5);
      });
      app.setErrorHandler((error: unknown, _req: BunRequest, res) => {
        seen.push((error as Error).message);
        res.status(500).json("failed");
      });
      await app.listen(0);
      try {
        const base = await app.getListenAddress();
        for (const path of ["/in-the-handler", "/later"])
          for (const response of [
            await app.fetch(path),
            await fetch(new URL(path, base)),
          ]) {
            expect([
              response.status,
              response.headers.get("Content-Encoding"),
              response.headers.get("Content-Type"),
              await response.text(),
            ]).toEqual([
              500,
              null,
              "application/json;charset=utf-8",
              '"failed"',
            ]);
          }
        expect(seen).toEqual(Array.from({ length: 4 }, () => "not this one"));
        expect(wrote).toEqual([false, false, false, false]);
        await Bun.sleep(5);
        expect(rejections).toEqual([]);
      } finally {
        process.off("unhandledRejection", onRejection);
        await app.close();
      }
    });
  }

  it("lets the error handler write() its answer", async () => {
    const app = new BunHttpAdapter();
    app.use((_req, res, next) => {
      res.addResponseTransform(refusing);
      next();
    });
    app.get("/", (_req, res) => {
      res.write("first");
    });
    app.setErrorHandler((_error: unknown, _req: BunRequest, res) => {
      res.status(500).write("fai");
      void res.end("led");
    });
    const response = await app.fetch("/");
    expect([response.status, await response.text()]).toEqual([500, "failed"]);
  });
});
