import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import http2 from "node:http2";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RemoteEndpointTarget } from "../../lib/index";
import { BunJobs, ConfigError, MemoryDriver } from "../../lib/index";
import { httpsExecute } from "../../lib/providers/https";
import { http3Problem } from "../../lib/queue/endpoint/target";
import type { RemoteJobHandler } from "../../lib/remote";
import { createRemoteExecutor } from "../../lib/remote";
import { serveHttp } from "../../lib/remote/serve";
import { testNamespace, waitFor } from "../helpers";
import {
  gate,
  invoke,
  job,
  SECRET,
  signedPost,
} from "../helpers/remoteExecutor";

/**
 * A target's `httpVersion` and `serveHttp({ http2 })`: concurrent invokes
 * sharing one HTTP/2 connection, `http-stream` streaming over HTTP/2, h2c
 * answered to a prior-knowledge client, HTTP/3 end to end where Bun's
 * `fetch` has it, and every refusal. Each with its control.
 */

const stops: (() => unknown)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) {
    await stop();
  }
});

let dir = "";
let cert = "";
let key = "";
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "bun-jobs-http-version-"));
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

/** Whether this Bun's fetch sends HTTP/3 with a target's tls. */
const HAS_HTTP3_TLS = http3Problem(true) === undefined;

/** A fresh context. */
function context(): BunJobs {
  const jobs = new BunJobs({
    namespace: testNamespace("httpver"),
    driver: new MemoryDriver(),
  });
  stops.push(() => jobs.close({ timeout: 100 }));
  return jobs;
}

/** A running remote worker on `jobs`, trusting the test's certificate. */
function remote(
  jobs: BunJobs,
  url: string,
  extra: Partial<RemoteEndpointTarget> = {},
  concurrency = 1,
) {
  const worker = jobs.remoteWorker(
    "media",
    {
      url,
      secret: SECRET,
      tls: { ca: cert },
      transportRetry: { attempts: 2, maxDelay: 20 },
      ...extra,
    },
    { pollInterval: 5, maxBlock: 10, lockDuration: 5_000, concurrency },
  );
  void worker.run();
  stops.push(() => worker.close({ force: true }));
  return worker;
}

/** A job's stored state. */
async function stateOf(jobs: BunJobs, id: string) {
  return (await jobs.queue("media").getJob(id))?.state;
}

/** Waits for a job to complete. */
async function completes(jobs: BunJobs, id: string, message: string) {
  await waitFor(async () => (await stateOf(jobs, id)) === "completed", {
    timeout: 10_000,
    message,
  });
}

/** An executor of `handlers`. */
function executorOf(handlers: Record<string, RemoteJobHandler>) {
  return createRemoteExecutor({ secret: SECRET, handlers });
}

describe("httpVersion: what it applies to", () => {
  const make = (extra: Record<string, unknown>) =>
    context().remoteWorker("media", {
      kind: "endpoint",
      url: "https://executor.example.com/jobs",
      secret: SECRET,
      ...extra,
    } as RemoteEndpointTarget);

  it("refuses a value it does not know", () => {
    expect(() => make({ httpVersion: "2.0" })).toThrow(ConfigError);
    expect(() => make({ httpVersion: 2 })).toThrow(
      'httpVersion must be "1.1", "2" or "3", not 2',
    );
  });

  it('refuses "2" and "3" on an http: url, saying why', () => {
    const local = { url: "http://127.0.0.1:9/jobs" };
    expect(() => make({ ...local, httpVersion: "2" })).toThrow(
      "Bun's fetch does not speak HTTP/2 in clear (h2c)",
    );
    expect(() => make({ ...local, httpVersion: "3" })).toThrow(
      "HTTP/3 is always encrypted",
    );
    // The control: HTTP/1.1 on the same url is fine.
    expect(() => make({ ...local, httpVersion: "1.1" })).not.toThrow();
  });

  it("refuses it with the bindings that send no HTTP requests of their own", () => {
    const refused = "httpVersion applies to the http and http-stream bindings";
    for (const extra of [
      { url: "tcp+tls://executor.example.com:7443" },
      { url: "wss://executor.example.com/jobs" },
      { binding: "sse" },
      { url: undefined, listen: "ws://127.0.0.1:8443/bun-jobs" },
      {
        url: undefined,
        provider: httpsExecute({ url: "https://executor.example.com/jobs" }),
      },
    ]) {
      for (const httpVersion of ["1.1", "2"]) {
        expect(() => make({ ...extra, httpVersion })).toThrow(refused);
      }
    }
  });

  it("takes every version on an https: url with either HTTP binding (the control)", () => {
    for (const binding of [undefined, "http", "http-stream"]) {
      for (const httpVersion of ["1.1", "2"]) {
        expect(() => make({ binding, httpVersion })).not.toThrow();
      }
    }
    // Without tls, "3" is taken on any Bun.
    expect(() => make({ httpVersion: "3" })).not.toThrow();
    if (HAS_HTTP3_TLS) {
      expect(() =>
        make({ httpVersion: "3", tls: { serverName: "executor.example.com" } }),
      ).not.toThrow();
    }
  });

  it('refuses "3" with tls on a Bun whose fetch cannot send it, naming the version it needs', () => {
    expect(http3Problem(true, "1.4.2")).toBe(
      'httpVersion "3" with tls needs Bun 1.5.0 or later, whose fetch sends HTTP/3 with a target\'s tls, and this is Bun 1.4.2',
    );
    expect(http3Problem(true, "1.4.5")).toContain(
      "with tls needs Bun 1.5.0 or later",
    );
    expect(http3Problem(true, "1.4.9-canary.3+abc")).toContain(
      "1.4.9-canary.3",
    );
    // The controls: the release itself and later ones, canaries included,
    // and any Bun without tls.
    expect(http3Problem(true, "1.5.0")).toBeUndefined();
    expect(http3Problem(true, "1.5.1-canary.2+abc")).toBeUndefined();
    expect(http3Problem(true, "2.0.0")).toBeUndefined();
    expect(http3Problem(false, "1.4.2")).toBeUndefined();
    expect(http3Problem(false, "1.4.5")).toBeUndefined();
    for (const tls of [
      { ca: "-----BEGIN CERTIFICATE-----" },
      { serverName: "x.example" },
    ]) {
      if (HAS_HTTP3_TLS) {
        expect(() => make({ httpVersion: "3", tls })).not.toThrow();
      } else {
        expect(() => make({ httpVersion: "3", tls })).toThrow(
          `httpVersion "3" with tls needs Bun 1.5.0 or later, whose fetch sends HTTP/3 with a target's tls, and this is Bun ${Bun.version}`,
        );
      }
    }
  });

  it("serveHttp refuses an http2 that is not a boolean", () => {
    const executor = executorOf({ echo: async (j) => j.data });
    expect(() =>
      serveHttp(executor, { port: 0, http2: "yes" as never }),
    ).toThrow("serveHttp(): http2 must be true or false");
  });

  it("serveHttp refuses http3 without tls, and one that is not a boolean", () => {
    const executor = executorOf({ echo: async (j) => j.data });
    expect(() => serveHttp(executor, { port: 0, http3: true })).toThrow(
      "serveHttp(): http3 needs tls: HTTP/3 is always encrypted",
    );
    expect(() =>
      serveHttp(executor, { port: 0, http3: 1 as never, tls: { cert, key } }),
    ).toThrow("serveHttp(): http3 must be true or false");
    // The control: http3 false needs no tls.
    const plain = serveHttp(executor, {
      port: 0,
      hostname: "127.0.0.1",
      http3: false,
    });
    stops.push(() => plain.stop(true));
    expect(plain.url.protocol).toBe("http:");
  });
});

describe('httpVersion "2"', () => {
  /**
   * An executor on `serveHttp({ http2, tls })` whose handler takes 300 ms,
   * recording the client port of every invoke.
   */
  function slowServer() {
    const ports: number[] = [];
    const executor = executorOf({
      slow: async () => {
        await Bun.sleep(300);
        return "ok";
      },
    });
    const served = serveHttp(
      (request) => {
        if (request.method === "POST") {
          ports.push(served.server.requestIP(request)?.port ?? -1);
        }
        return executor(request);
      },
      { port: 0, hostname: "127.0.0.1", tls: { cert, key }, http2: true },
    );
    stops.push(() => served.stop(true));
    return { url: `https://127.0.0.1:${served.port}/`, ports };
  }

  /** Five slow jobs run together; the client ports their invokes came from. */
  async function fiveTogether(extra: Partial<RemoteEndpointTarget>) {
    const server = slowServer();
    const jobs = context();
    remote(jobs, server.url, { binding: "http", ...extra }, 5);
    const added = await jobs
      .queue("media")
      .addBulk([1, 2, 3, 4, 5].map((n) => ({ name: "slow", data: n })));
    for (const one of added) {
      await completes(jobs, one.id, "a slow job never completed");
    }
    return server.ports;
  }

  it.skipIf(process.platform === "win32")(
    "sends concurrent invokes over one connection; HTTP/1.1 opens several (the control)",
    async () => {
      if (cert === "") {
        console.warn("openssl is not available: the HTTP/2 case is skipped");
        return;
      }
      const multiplexed = await fiveTogether({ httpVersion: "2" });
      expect(multiplexed.length).toBeGreaterThanOrEqual(5);
      expect(new Set(multiplexed).size).toBe(1);

      const separate = await fiveTogether({});
      expect(separate.length).toBeGreaterThanOrEqual(5);
      expect(new Set(separate).size).toBeGreaterThan(1);
    },
    30_000,
  );

  it.skipIf(process.platform === "win32")(
    "streams an http-stream answer over HTTP/2 to an executor that speaks nothing else; HTTP/1.1 cannot reach it (the control)",
    async () => {
      if (cert === "") {
        console.warn("openssl is not available: the HTTP/2 case is skipped");
        return;
      }
      const release = gate();
      const executor = executorOf({
        resize: async (j) => {
          await j.updateProgress(50);
          await j.log("resizing");
          await release.promise;
          return { bytes: 1 };
        },
      });
      // HTTP/1.1 refused outright: whatever reaches the executor is HTTP/2.
      const only2 = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        tls: { cert, key },
        http2: true,
        http1: false,
        fetch(request, server) {
          server.timeout(request, 0);
          return executor(request);
        },
      });
      stops.push(() => only2.stop(true));
      const url = `https://127.0.0.1:${only2.port}/`;

      const jobs = context();
      const worker = remote(jobs, url, {
        binding: "http-stream",
        httpVersion: "2",
      });
      const added = await jobs.queue("media").add("resize", {});
      await waitFor(
        async () =>
          (await jobs.queue("media").getJob(added.id))?.progress === 50,
        { timeout: 10_000, message: "progress never arrived over HTTP/2" },
      );
      expect(await stateOf(jobs, added.id)).toBe("active");
      expect(worker.target.remote?.binding).toBe("http-stream");
      release.open();
      await completes(jobs, added.id, "the streamed job never completed");
      expect((await jobs.queue("media").getJobLogs(added.id)).logs).toEqual([
        "resizing",
      ]);

      const old = context();
      remote(old, url, { binding: "http-stream" });
      const other = await old.queue("media").add("resize", {});
      await Bun.sleep(500);
      expect(await stateOf(old, other.id)).not.toBe("completed");
      expect((await old.queue("media").getJob(other.id))?.progress ?? 0).toBe(
        0,
      );
    },
    30_000,
  );
});

describe("serveHttp({ http2: true }) without tls: h2c", () => {
  /** What a prior-knowledge HTTP/2 client gets for `request`. */
  async function priorKnowledge(origin: string, request: Request) {
    return await new Promise<{ status: number; body: string } | string>(
      (resolve) => {
        const client = http2.connect(origin);
        const timer = setTimeout(() => {
          client.destroy();
          resolve("no answer");
        }, 3_000);
        client.on("error", (error) => {
          clearTimeout(timer);
          resolve(`error: ${error.message}`);
        });
        const url = new URL(request.url);
        const headers: Record<string, string> = {
          ":method": request.method,
          ":path": url.pathname + url.search,
        };
        request.headers.forEach((value, name) => {
          headers[name] = value;
        });
        void request.text().then((body) => {
          const stream = client.request(headers);
          let status = 0;
          let text = "";
          stream.on("response", (answer) => {
            status = Number(answer[":status"]);
          });
          stream.setEncoding("utf8");
          stream.on("data", (chunk: string) => {
            text += chunk;
          });
          stream.on("end", () => {
            clearTimeout(timer);
            client.close();
            resolve({ status, body: text });
          });
          stream.on("error", (error) => {
            clearTimeout(timer);
            client.destroy();
            resolve(`error: ${error.message}`);
          });
          stream.end(body);
        });
      },
    );
  }

  it("answers a prior-knowledge HTTP/2 client in clear, and HTTP/1.1 on the same port; without http2 it does not (the control)", async () => {
    const executor = executorOf({ echo: async (j) => j.data });
    const h2c = serveHttp(executor, {
      port: 0,
      hostname: "127.0.0.1",
      http2: true,
    });
    stops.push(() => h2c.stop(true));
    expect(h2c.url.protocol).toBe("http:");
    const origin = `http://127.0.0.1:${h2c.port}`;

    const health = await priorKnowledge(
      origin,
      new Request(`${origin}/healthz`),
    );
    expect(health).toMatchObject({ status: 200 });
    const answered = await priorKnowledge(
      origin,
      await signedPost(`${origin}/`, invoke([job({ name: "echo", data: 7 })])),
    );
    expect(answered).toMatchObject({ status: 200 });
    expect(JSON.parse((answered as { body: string }).body)).toMatchObject({
      outcomes: [{ op: "result", result: 7 }],
    });
    const plain = await fetch(`${origin}/healthz`);
    expect(plain.status).toBe(200);

    const h1 = serveHttp(executor, { port: 0, hostname: "127.0.0.1" });
    stops.push(() => h1.stop(true));
    const refused = await priorKnowledge(
      `http://127.0.0.1:${h1.port}`,
      new Request(`http://127.0.0.1:${h1.port}/healthz`),
    );
    // No HTTP/2 answer at all: the connection fails or ends unanswered.
    expect(typeof refused).toBe("string");
  });
});

describe('httpVersion "3"', () => {
  /** An executor on `serveHttp(executor, { http3: true, tls, ...extra })`. */
  function http3Server(extra: { http2?: boolean } = {}) {
    const executor = executorOf({ echo: async (j) => j.data });
    const served = serveHttp(executor, {
      port: 0,
      hostname: "127.0.0.1",
      tls: { cert, key },
      http3: true,
      ...extra,
    });
    stops.push(() => served.stop(true));
    return served;
  }

  /**
   * Runs `http3-worker.ts` against `url` in a process of its own, trusting
   * the test's certificate through `NODE_EXTRA_CA_CERTS` when `trust`.
   */
  async function workerProcess(url: string, trust: boolean) {
    const env: Record<string, string> = { ...process.env } as Record<
      string,
      string
    >;
    delete env.NODE_EXTRA_CA_CERTS;
    if (trust) {
      env.NODE_EXTRA_CA_CERTS = join(dir, "cert.pem");
    }
    const child = Bun.spawn(
      [
        process.execPath,
        join(import.meta.dir, "../fixtures/remote/http3-worker.ts"),
        url,
        SECRET,
      ],
      { env, stdout: "pipe", stderr: "pipe" },
    );
    const [out, err] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    const line = out.trim().split("\n").at(-1) ?? "";
    try {
      return JSON.parse(line) as { state?: string; returnValue?: unknown };
    } catch {
      throw new Error(`the worker process printed no result: ${out} ${err}`);
    }
  }

  it.skipIf(process.platform === "win32" || !HAS_HTTP3_TLS)(
    "runs a job over HTTP/3 with the target's tls; HTTP/2 cannot reach an executor without http2 (the control)",
    async () => {
      if (cert === "") {
        console.warn("openssl is not available: the HTTP/3 case is skipped");
        return;
      }
      const served = http3Server();
      const url = `https://127.0.0.1:${served.port}/`;

      const jobs = context();
      remote(jobs, url, { httpVersion: "3", binding: "http" });
      const added = await jobs.queue("media").add("echo", 3);
      await completes(jobs, added.id, "the job never completed over HTTP/3");
      expect((await jobs.queue("media").getJob(added.id))?.returnValue).toBe(3);

      const other = context();
      remote(other, url, { httpVersion: "2", binding: "http" });
      const two = await other.queue("media").add("echo", 2);
      await Bun.sleep(500);
      expect(await stateOf(other, two.id)).not.toBe("completed");
    },
    30_000,
  );

  it.skipIf(process.platform === "win32")(
    "runs a job over HTTP/3 without tls on any Bun, the certificate trusted by the process; untrusted, it never completes (the control)",
    async () => {
      if (cert === "") {
        console.warn("openssl is not available: the HTTP/3 case is skipped");
        return;
      }
      const served = http3Server();
      const url = `https://127.0.0.1:${served.port}/`;
      const trusted = await workerProcess(url, true);
      expect(trusted).toEqual({ state: "completed", returnValue: 3 });
      const untrusted = await workerProcess(url, false);
      expect(untrusted.state).not.toBe("completed");
    },
    30_000,
  );

  it.skipIf(process.platform === "win32")(
    "with http2 too: HTTP/2 and HTTP/1.1 on the TCP port, HTTP/3 on the UDP port, Alt-Svc naming it",
    async () => {
      if (cert === "") {
        console.warn("openssl is not available: the HTTP/3 case is skipped");
        return;
      }
      const served = http3Server({ http2: true });
      const url = `https://127.0.0.1:${served.port}/healthz`;
      const one = await fetch(url, { tls: { ca: cert } });
      expect(one.status).toBe(200);
      expect(one.headers.get("alt-svc")).toContain(`h3=":${served.port}"`);
      const two = await fetch(url, {
        tls: { ca: cert },
        protocol: "http2",
      } as RequestInit);
      expect(two.status).toBe(200);
      if (HAS_HTTP3_TLS) {
        const three = await fetch(url, {
          tls: { ca: cert },
          protocol: "http3",
        } as RequestInit);
        expect(three.status).toBe(200);
      }
      // The control: without http3 nothing names an HTTP/3 port.
      const h2only = serveHttp(executorOf({}), {
        port: 0,
        hostname: "127.0.0.1",
        tls: { cert, key },
        http2: true,
      });
      stops.push(() => h2only.stop(true));
      const none = await fetch(`https://127.0.0.1:${h2only.port}/healthz`, {
        tls: { ca: cert },
      });
      expect(none.headers.get("alt-svc")).toBeNull();
    },
    30_000,
  );

  it.skipIf(HAS_HTTP3_TLS)(
    "with tls, is refused at once on this Bun, before anything is sent",
    () => {
      expect(() =>
        context().remoteWorker("media", {
          kind: "endpoint",
          url: "https://127.0.0.1:9/",
          secret: SECRET,
          httpVersion: "3",
          tls: { ca: "-----BEGIN CERTIFICATE-----" },
        }),
      ).toThrow(`with tls needs Bun 1.5.0 or later`);
    },
  );
});
