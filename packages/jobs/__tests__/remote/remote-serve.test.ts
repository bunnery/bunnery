import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { BunJobs, ConfigError, MemoryDriver } from "../../lib/index";
import { createRemoteExecutor } from "../../lib/remote";
import { serveHttp } from "../../lib/remote/serve";
import { testNamespace, waitFor } from "../helpers";
import { invoke, job, SECRET, signedPost } from "../helpers/remoteExecutor";

/**
 * `serveHttp()`: the executor on `Bun.serve`, its mount path and health
 * routes, its port from `PORT`, a silent long job outliving Bun's idle
 * timer, and HTTPS reached by a worker that trusts a private CA.
 */

const stops: (() => unknown)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) {
    await stop();
  }
});

/** An executor with one quick handler. */
function executor() {
  return createRemoteExecutor({
    secret: SECRET,
    handlers: { echo: async (j) => j.data },
  });
}

describe("serveHttp", () => {
  it("serves the executor at its path, the health routes at the root too, and 404 elsewhere", async () => {
    const server = serveHttp(executor(), {
      port: 0,
      hostname: "127.0.0.1",
      path: "/bun-jobs/",
    });
    stops.push(() => server.stop(true));
    expect(server.url.href).toBe(`http://127.0.0.1:${server.port}/bun-jobs`);
    expect(server.port).toBeGreaterThan(0);

    const answered = await fetch(
      await signedPost(
        server.url.href,
        invoke([job({ name: "echo", data: 7 })]),
      ),
    );
    expect(answered.status).toBe(200);
    expect(await answered.json()).toMatchObject({
      outcomes: [{ op: "result", result: 7 }],
    });
    for (const path of ["/healthz", "/readyz", "/bun-jobs/healthz"]) {
      const response = await fetch(new URL(path, server.url));
      expect({ path, status: response.status }).toEqual({ path, status: 200 });
    }
    const outside = await fetch(new URL("/elsewhere", server.url));
    expect(outside.status).toBe(404);
    expect((await outside.json()) as unknown).toMatchObject({ status: 404 });
  });

  it("listens on PORT when no port is given, and refuses unusable options", () => {
    const before = process.env.PORT;
    try {
      process.env.PORT = "0";
      const server = serveHttp(executor(), { hostname: "127.0.0.1" });
      stops.push(() => server.stop(true));
      expect(server.port).toBeGreaterThan(0);
      process.env.PORT = "eighty";
      expect(() => serveHttp(executor())).toThrow(ConfigError);
      expect(() => serveHttp(executor())).toThrow("PORT environment variable");
    } finally {
      if (before === undefined) {
        delete process.env.PORT;
      } else {
        process.env.PORT = before;
      }
    }
    expect(() => serveHttp(executor(), { port: 0, path: "bun-jobs" })).toThrow(
      'path must be a path starting with "/"',
    );
    expect(() =>
      serveHttp(executor(), { port: 0, tls: { cert: "", key: "" } }),
    ).toThrow("tls must be { cert, key, ca?, passphrase? }");
    expect(() => serveHttp("not an executor" as never, { port: 0 })).toThrow(
      "the first argument is the executor",
    );
  });

  it("keeps a quiet stream open past Bun's idle timeout, where a plain Bun.serve cuts it (the control)", async () => {
    // A stand-in for a streamed answer that goes quiet for longer than Bun's
    // default idle timeout (10 s) between two frames.
    const encoder = new TextEncoder();
    const quietFor =
      (ms: number) =>
      async (request: Request): Promise<Response> => {
        await request.text();
        return new Response(
          new ReadableStream<Uint8Array>({
            async start(controller) {
              controller.enqueue(encoder.encode(": open\n\n"));
              await Bun.sleep(ms);
              controller.enqueue(encoder.encode("data: late\n\n"));
              controller.close();
            },
          }),
          { headers: { "content-type": "text/event-stream" } },
        );
      };
    const served = serveHttp(quietFor(12_500), {
      port: 0,
      hostname: "127.0.0.1",
    });
    stops.push(() => served.stop(true));
    // Quiet for longer here: Bun checks idle connections on a coarse tick, so
    // its 10 s cut can come a few seconds late, and a gap of 12.5 s raced it
    // on a loaded machine. Cut or not, the answer is due well inside 20 s.
    const plain = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: quietFor(20_000),
    });
    stops.push(() => plain.stop(true));

    const send = async (url: string) => {
      try {
        const response = await fetch(url, { method: "POST", body: "{}" });
        return { text: await response.text() };
      } catch (error) {
        return { error: (error as Error).message };
      }
    };
    // The executor's own stream, on a plain Bun.serve: its heartbeats keep a
    // job that is silent for as long alive.
    const streaming = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: createRemoteExecutor({
        secret: SECRET,
        handlers: {
          slow: async () => {
            await Bun.sleep(12_500);
            return "late";
          },
        },
      }),
    });
    stops.push(() => streaming.stop(true));
    const beating = (async () => {
      try {
        const response = await fetch(
          await signedPost(
            `http://127.0.0.1:${streaming.port}/`,
            invoke([job({ name: "slow" })]),
            { headers: { accept: "text/event-stream" } },
          ),
        );
        return { text: await response.text() };
      } catch (error) {
        return { error: (error as Error).message };
      }
    })();

    const [kept, cut, beat] = await Promise.all([
      send(served.url.href),
      send(`http://127.0.0.1:${plain.port}/`),
      beating,
    ]);
    expect(kept).toEqual({ text: ": open\n\ndata: late\n\n" });
    expect(cut).toHaveProperty("error");
    expect(beat).not.toHaveProperty("error");
    expect((beat as { text: string }).text).toContain("event: heartbeat");
    expect((beat as { text: string }).text).toContain("event: result");
  }, 30_000);
});

describe("HTTPS with a private CA", () => {
  let dir = "";
  let cert = "";
  let key = "";

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "bun-jobs-serve-tls-"));
    const made = Bun.spawnSync([
      "openssl",
      "req",
      "-x509",
      "-newkey",
      "ec",
      "-pkeyopt",
      "ec_paramgen_curve:prime256v1",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=executor.test",
      "-addext",
      "subjectAltName=DNS:executor.test,IP:127.0.0.1",
      "-keyout",
      join(dir, "key.pem"),
      "-out",
      join(dir, "cert.pem"),
    ]);
    if (made.exitCode === 0) {
      cert = await Bun.file(join(dir, "cert.pem")).text();
      key = await Bun.file(join(dir, "key.pem")).text();
    }
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  /** A worker on a fresh context, running against `url` with `tls`. */
  function worker(url: string, tls?: { ca: string; serverName?: string }) {
    const jobs = new BunJobs({
      namespace: testNamespace("tls"),
      driver: new MemoryDriver(),
    });
    stops.push(() => jobs.close({ timeout: 100 }));
    const remote = jobs.remoteWorker(
      "media",
      {
        url,
        secret: SECRET,
        transportRetry: { attempts: 2, maxDelay: 20 },
        ...(tls === undefined ? {} : { tls }),
      },
      { pollInterval: 5, maxBlock: 10, lockDuration: 2_000 },
    );
    void remote.run();
    stops.push(() => remote.close({ force: true }));
    return jobs;
  }

  it.skipIf(process.platform === "win32")(
    "a worker given the CA reaches the executor over HTTPS; one without it does not (the control)",
    async () => {
      if (cert === "") {
        console.warn("openssl is not available: the HTTPS case is skipped");
        return;
      }
      const server = serveHttp(executor(), {
        port: 0,
        hostname: "127.0.0.1",
        tls: { cert, key },
        path: "/jobs",
      });
      stops.push(() => server.stop(true));
      expect(server.url.protocol).toBe("https:");
      const url = `https://127.0.0.1:${server.port}/jobs`;

      const trusted = worker(url, { ca: cert });
      const one = await trusted.queue("media").add("echo", 1);
      await waitFor(
        async () =>
          (await trusted.queue("media").getJob(one.id))?.state === "completed",
        {
          timeout: 5_000,
          message: "the trusting worker never completed its job",
        },
      );

      const untrusting = worker(url);
      const two = await untrusting.queue("media").add("echo", 2);
      await Bun.sleep(500);
      expect((await untrusting.queue("media").getJob(two.id))?.state).not.toBe(
        "completed",
      );

      // serverName: the certificate names executor.test, reached by address.
      const named = worker(url, { ca: cert, serverName: "executor.test" });
      const three = await named.queue("media").add("echo", 3);
      await waitFor(
        async () =>
          (await named.queue("media").getJob(three.id))?.state === "completed",
        {
          timeout: 5_000,
          message: "the worker naming the server never completed its job",
        },
      );
    },
    20_000,
  );
});
