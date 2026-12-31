/**
 * A remote worker that listens over TCP (binding `tcp-reverse`): a target's
 * own `listen` on `tcp+tls:`, `tcp:` or `unix:`, or the `tcpListen`
 * provider with its own address. Executors dial in over plain TCP, TLS or a
 * Unix socket, and each connection is a session of binary frames. The
 * executor here is the hand-written one of `helpers/dialIn.ts` over a real
 * socket, so the worker's side is what is tested: the binary hello, the
 * seal both ways, the key a rotated secret verifies with, the signed
 * refusal frame, and a resume after a cut.
 */

import type { DuplexSession } from "../../lib/provider/index";
import type { DialOptions } from "../helpers/dialIn";
import { getPort, noopLogger } from "@bunnery/common";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BunJobs, MemoryDriver } from "../../lib/index";
import { tcpListen } from "../../lib/providers/tcp";
import { tcpFacet } from "../../lib/providers/tcp/facet";
import { parseTcpUrl } from "../../lib/providers/tcp/socket";
import { testNamespace, waitFor } from "../helpers";
import { dialIn } from "../helpers/dialIn";
import { SECRET } from "../helpers/remoteExecutor";

const OLD_SECRET = "an-older-secret-still-accepted-0123456789";

const cleanup: (() => unknown)[] = [];

afterEach(async () => {
  for (const step of cleanup.splice(0).reverse()) {
    await step();
  }
});

function context(): BunJobs {
  const jobs = new BunJobs({
    namespace: testNamespace("rtcpl"),
    driver: new MemoryDriver(),
    logger: noopLogger,
  });
  cleanup.push(() => jobs.close({ timeout: 100 }));
  return jobs;
}

/** What {@link listening} sets up beside the address. */
interface ListenExtra {
  /** The executors the target's `listen` accepts. */
  executors?: string[];
  /** The listener's certificate. */
  tls?: { cert: string; key: string; ca?: string; requestCert?: boolean };
  secret?: string | string[];
  /** A target's own `listen` (the built-in listener), or `tcpListen` with its own address. Default `"listen"`. */
  via?: "listen" | "tcpListen";
}

/** A worker listening on `url`. */
function listening(jobs: BunJobs, url: string, extra: ListenExtra = {}) {
  const tls = extra.tls === undefined ? {} : { tls: extra.tls };
  const worker = jobs.remoteWorker(
    "media",
    {
      ...(extra.via === "tcpListen"
        ? { provider: tcpListen({ url, ...tls }) }
        : {
            listen: {
              url,
              ...tls,
              ...(extra.executors === undefined
                ? {}
                : { executors: extra.executors }),
            },
          }),
      secret: extra.secret ?? SECRET,
      health: { canary: false, readinessIntervalMs: 0 },
      heartbeat: { resumeWindowMs: 5_000 },
    },
    { pollInterval: 5, maxBlock: 10, lockDuration: 5_000, concurrency: 5 },
  );
  void worker.run();
  cleanup.push(() => worker.close());
  return worker;
}

/**
 * Dials `url` as an executor would: the preface, the framing, TLS. The
 * worker begins to listen a moment after it starts, so a refused connection
 * is tried again for up to `withinMs`; a TLS failure is not.
 */
async function connect(
  url: string,
  tls?: { ca?: string; serverName?: string; cert?: string; key?: string },
  withinMs = 3_000,
): Promise<DuplexSession> {
  const parsed = parseTcpUrl(url);
  if (!parsed.ok) {
    throw new Error(parsed.reason);
  }
  const facet = tcpFacet({ endpoint: parsed.endpoint });
  const until = Date.now() + withinMs;
  for (;;) {
    try {
      const duplex = await facet.open!({
        signal: new AbortController().signal,
        logger: noopLogger,
        fetch,
        now: Date.now,
        kind: "job",
        endpoint: { url, label: parsed.endpoint.label },
        headers: {},
        ...(tls === undefined ? {} : { tls }),
      });
      cleanup.push(() => duplex.close());
      return duplex;
    } catch (error) {
      if (
        Date.now() > until ||
        !String((error as Error).message).includes("could not connect")
      ) {
        throw error;
      }
      await Bun.sleep(20);
    }
  }
}

/** An executor dialling in over `duplex` in binary frames; it finishes each job at once unless `hold`. */
function dial(
  duplex: DuplexSession,
  options: DialOptions & { hold?: boolean } = {},
) {
  const { hold, ...rest } = options;
  return dialIn(
    { executor: duplex },
    { encoding: "binary", auto: hold !== true, ...rest },
  );
}

async function settled(jobs: BunJobs, id: string) {
  await waitFor(
    async () => (await jobs.queue("media").getJob(id))?.state === "completed",
    { timeout: 8_000 },
  );
  return (await jobs.queue("media").getJob(id))!;
}

describe("a TCP listen: executors dial in", () => {
  it("admits a binary hello over loopback tcp, answers an unsealed welcome, and runs a job", async () => {
    const jobs = context();
    const port = await getPort();
    const url = `tcp://127.0.0.1:${port}`;
    const worker = listening(jobs, url);
    const job = await jobs.queue("media").add("resize", { n: 1 });
    await Bun.sleep(100);
    expect((await jobs.queue("media").getJob(job.id))?.state).toBe("waiting");
    const executor = await dial(await connect(url), { result: { ok: 1 } });
    expect(executor.welcome?.op).toBe("welcome");
    expect(executor.welcome?.role).toBe("gateway");
    expect(executor.welcome?.seal, "loopback: MAC'd, not sealed").toBe(
      undefined,
    );
    expect(executor.channel.sealed).toBe(false);
    expect((await settled(jobs, job.id)).returnValue).toEqual({ ok: 1 });
    expect(worker.target.remote).toMatchObject({ binding: "tcp-reverse" });
  });

  it("seals the session when the executor asks (tcpListen with its own address)", async () => {
    const jobs = context();
    const url = `tcp://127.0.0.1:${await getPort()}`;
    const worker = listening(jobs, url, { via: "tcpListen" });
    const executor = await dial(await connect(url), { seal: true });
    expect(executor.welcome?.seal).toBe(true);
    expect(executor.channel.sealed).toBe(true);
    const job = await jobs.queue("media").add("resize", {});
    expect((await settled(jobs, job.id)).returnValue).toBe("done");
    expect(worker.target.remote).toMatchObject({ binding: "tcp-reverse" });
  });

  it("seals the session on plain tcp beyond loopback, though the executor did not ask", async () => {
    const jobs = context();
    const port = await getPort({ host: "0.0.0.0" });
    listening(jobs, `tcp://0.0.0.0:${port}`);
    // The executor reaches it over loopback, so it does not ask; the worker
    // listens everywhere, so it cannot vouch for the path, and seals.
    const executor = await dial(await connect(`tcp://127.0.0.1:${port}`));
    expect(executor.welcome?.seal).toBe(true);
    expect(executor.channel.sealed).toBe(true);
    const job = await jobs.queue("media").add("resize", {});
    expect((await settled(jobs, job.id)).returnValue).toBe("done");
  });

  it("signs and seals with the key the executor's hello verified with, when the secret is rotating", async () => {
    const jobs = context();
    const url = `tcp://0.0.0.0:${await getPort({ host: "0.0.0.0" })}`;
    listening(jobs, url, { secret: [SECRET, OLD_SECRET] });
    // An executor that holds only the old key.
    const executor = await dial(
      await connect(url.replace("0.0.0.0", "127.0.0.1")),
      { keys: [new TextEncoder().encode(OLD_SECRET)] },
    );
    expect(executor.welcome?.op).toBe("welcome");
    expect(executor.channel.sealed).toBe(true);
    const job = await jobs.queue("media").add("resize", {});
    expect((await settled(jobs, job.id)).returnValue).toBe("done");
  });

  it("listens on a unix socket", async () => {
    const dir = mkdtempSync(join(tmpdir(), "bun-jobs-tcpl-"));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    const jobs = context();
    const url = `unix://${join(dir, "worker.sock")}`;
    listening(jobs, url, { via: "tcpListen" });
    await Bun.sleep(50);
    const executor = await dial(await connect(url), { result: "unix" });
    expect(executor.channel.sealed).toBe(false);
    const job = await jobs.queue("media").add("resize", {});
    expect((await settled(jobs, job.id)).returnValue).toBe("unix");
  });
});

describe("a TCP listen: refusals", () => {
  it("refuses an executor it does not list with a signed refusal frame naming EXECUTOR_UNKNOWN", async () => {
    const jobs = context();
    const url = `tcp://127.0.0.1:${await getPort()}`;
    listening(jobs, url, { executors: ["media-1"] });
    const duplex = await connect(url);
    const refused = await dial(duplex, { name: "intruder" });
    expect(refused.welcome?.op, "a MAC'd close in the welcome's place").toBe(
      "close",
    );
    expect(refused.welcome?.code).toBe("EXECUTOR_UNKNOWN");
    await duplex.closed;

    // The one it lists is admitted.
    const admitted = await dial(await connect(url), { name: "media-1" });
    expect(admitted.welcome?.op).toBe("welcome");
  });

  it("answers a hello that does not verify with no frame at all", async () => {
    const jobs = context();
    const url = `tcp://127.0.0.1:${await getPort()}`;
    listening(jobs, url);
    const duplex = await connect(url);
    const refused = await dial(duplex, {
      keys: [new TextEncoder().encode("not-the-secret-at-all-0123456789")],
    });
    expect(refused.welcome, "nothing signed answers a stranger").toBe(
      undefined,
    );
    await duplex.closed;
  });

  it("refuses a target that gives listen and tcpListen both, and a plain listen it cannot keep safe", () => {
    const jobs = context();
    const target = (extra: Record<string, unknown>) => () =>
      jobs.remoteWorker("media", { secret: SECRET, ...extra } as never);
    expect(
      target({
        listen: "tcp://127.0.0.1:7443",
        provider: tcpListen({ url: "tcp://127.0.0.1:7443" }),
      }),
    ).toThrow(
      "takes listen or a provider that names its own address, not both",
    );
    expect(target({ listen: "tcp+tls://0.0.0.0:7443" })).toThrow(
      "listen on tcp+tls: needs tls { cert, key }",
    );
    expect(
      target({
        listen: { url: "unix:///tmp/w.sock", tls: { cert: "c", key: "k" } },
      }),
    ).toThrow("listen takes tls only on tcp+tls:, not unix:");
    expect(target({ listen: "tcp://0.0.0.0:7443/jobs" })).toThrow(
      "listen: a tcp: URL has no path",
    );
    expect(target({ listen: "quic://0.0.0.0:7443" })).toThrow(
      "with no provider, listen is wss:, ws: on a loopback address, ws+unix:, tcp+tls:, tcp:, unix: or udp:",
    );
  });
});

describe("tcpListen: config", () => {
  it("refuses what it cannot use, naming it", () => {
    const cases: [unknown, string][] = [
      [{}, "url is required"],
      [{ url: "https://x" }, "the scheme must be tcp+tls:, tcp: or unix:"],
      [
        { url: "tcp://0.0.0.0:7443", tls: { cert: "c", key: "k" } },
        "tls applies to a tcp+tls: URL only",
      ],
      [
        { url: "tcp+tls://0.0.0.0:7443", tls: { cert: "c" } },
        "tls.key is required",
      ],
      [{ url: "tcp+tls://0.0.0.0:7443" }, "tls is required on a tcp+tls: URL"],
      [
        { url: "tcp://0.0.0.0:7443", maxFrameBytes: 1024 },
        "maxFrameBytes must be a whole number of bytes from 65536",
      ],
      [
        { url: "tcp://0.0.0.0:7443", maxBufferedBytes: 1.5 },
        "maxBufferedBytes must be a whole number of bytes",
      ],
      [{ url: "tcp://0.0.0.0:7443", port: 1 }, "tcpListen does not take port"],
    ];
    for (const [config, message] of cases) {
      expect(() => tcpListen(config as never), JSON.stringify(config)).toThrow(
        message,
      );
    }
    expect(tcpListen({ url: "tcp://0.0.0.0:7443" }).provider.name).toBe(
      "@bunnery/jobs:tcp-reverse",
    );
  });
});

describe("a TCP listen: resume after a cut", () => {
  it("resumes a sealed session on a new connection, and the held job completes", async () => {
    const jobs = context();
    const port = await getPort({ host: "0.0.0.0" });
    listening(jobs, `tcp://0.0.0.0:${port}`);
    const url = `tcp://127.0.0.1:${port}`;
    const first = await connect(url);
    const executor = await dial(first, { hold: true, executor: "ex-1" });
    expect(executor.channel.sealed).toBe(true);
    const job = await jobs.queue("media").add("resize", { n: 2 });
    await waitFor(() => executor.running.size === 1);
    // The connection drops under the session.
    executor.channel.detach();
    await first.close();
    const again = await connect(url);
    const resumed = await dial(again, {
      executor: "ex-1",
      resume: { sid: executor.sid, received: executor.channel.delivered },
      channel: executor.channel,
      hold: true,
    });
    expect(resumed.welcome?.op).toBe("welcome");
    expect(resumed.welcome?.resumed).not.toBeNull();
    expect(resumed.welcome?.seal, "a resume keeps the seal").toBe(true);
    await executor.finish(job.id, "after the cut");
    expect((await settled(jobs, job.id)).returnValue).toBe("after the cut");
  });
});

describe("a TCP listen over tcp+tls", () => {
  let dir = "";
  let server: { cert: string; key: string } | undefined;
  let client: { cert: string; key: string } | undefined;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "bun-jobs-tcpl-tls-"));
    server = selfSigned(dir, "worker.test");
    client = selfSigned(dir, "executor.test");
    if (server === undefined || client === undefined) {
      console.warn("SKIP the tcp+tls listen tests: openssl is not available");
    }
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("an executor that trusts the worker's certificate dials in; one that does not cannot", async () => {
    if (server === undefined) {
      return;
    }
    const jobs = context();
    const url = `tcp+tls://127.0.0.1:${await getPort()}`;
    listening(jobs, url, { tls: server });
    await Bun.sleep(50);
    const executor = await dial(
      await connect(url, { ca: server.cert, serverName: "worker.test" }),
      { result: "tls" },
    );
    expect(executor.welcome?.op).toBe("welcome");
    expect(executor.channel.sealed, "TLS: MAC'd, not sealed").toBe(false);
    const job = await jobs.queue("media").add("resize", {});
    expect((await settled(jobs, job.id)).returnValue).toBe("tls");
    await expect(connect(url, { serverName: "worker.test" })).rejects.toThrow(
      "does not verify",
    );
  });

  it.each(["tcpListen", "listen"] as const)(
    "with requestCert, admits only an executor with a client certificate the CA signed (%s)",
    async (via) => {
      if (server === undefined || client === undefined) {
        return;
      }
      const jobs = context();
      const url = `tcp+tls://127.0.0.1:${await getPort()}`;
      listening(jobs, url, {
        tls: { ...server, ca: client.cert, requestCert: true },
        ...(via === "tcpListen" ? { via } : {}),
      });
      await Bun.sleep(50);
      const trusted = await dial(
        await connect(url, {
          ca: server.cert,
          serverName: "worker.test",
          ...client,
        }),
      );
      expect(trusted.welcome?.op).toBe("welcome");
      const anonymous = await connect(url, {
        ca: server.cert,
        serverName: "worker.test",
      }).then(
        (duplex) => dial(duplex),
        () => undefined,
      );
      expect(anonymous?.welcome, "no client certificate: no session").toBe(
        undefined,
      );
    },
  );
});

/** A self-signed certificate and key for `name` (and 127.0.0.1), or `undefined` without openssl. */
function selfSigned(
  directory: string,
  name: string,
): { cert: string; key: string } | undefined {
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
    `/CN=${name}`,
    "-addext",
    `subjectAltName=DNS:${name},IP:127.0.0.1`,
    "-keyout",
    join(directory, `${name}.key`),
    "-out",
    join(directory, `${name}.pem`),
  ]);
  if (made.exitCode !== 0) {
    return undefined;
  }
  return {
    cert: readFileSync(join(directory, `${name}.pem`), "utf8"),
    key: readFileSync(join(directory, `${name}.key`), "utf8"),
  };
}
