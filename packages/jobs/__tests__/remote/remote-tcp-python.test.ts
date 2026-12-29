/**
 * The `tcp` binding against an executor that shares no code with
 * @bunnery/jobs: `__tests__/fixtures/polyglot/python_tcp_executor.py`,
 * Python's standard library alone. A remote worker runs jobs on it over
 * loopback TCP, a Unix socket and TLS; a worker with the wrong secret, and
 * one that needs sealing (which the fixture cannot give), get nothing run.
 *
 * Skipped, visibly, without `python3` on the PATH.
 */

import type { Subprocess } from "bun";
import { noopLogger } from "@bunnery/common";
import { afterAll, afterEach, describe, expect, it } from "bun:test";
import process from "node:process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { BunJobs, MemoryDriver } from "../../lib/index";
import { testNamespace, waitFor } from "../helpers";
import { SECRET } from "../helpers/remoteExecutor";

const PYTHON = Bun.which("python3");
const FIXTURE = join(
  import.meta.dir,
  "..",
  "fixtures",
  "polyglot",
  "python_tcp_executor.py",
);
if (PYTHON === null) {
  console.warn(
    "SKIP the Python tcp executor tests: python3 is not on the PATH",
  );
}

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const step of cleanup.splice(0).reverse()) {
    await step();
  }
});
const dir = mkdtempSync(join(tmpdir(), "bun-jobs-tcp-py-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** Starts the fixture with `args`; resolves its URL once it listens. */
async function python(
  args: string[],
  secret: string = SECRET,
): Promise<string> {
  const child: Subprocess<"ignore", "pipe", "pipe"> = Bun.spawn(
    [PYTHON!, "-I", FIXTURE, ...args],
    {
      env: { PATH: process.env.PATH ?? "", BUN_JOBS_SECRET: secret },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  cleanup.push(() => child.kill());
  const reader = child.stdout.getReader();
  let text = "";
  while (!text.includes("\n")) {
    const { value, done } = await reader.read();
    if (done) {
      throw new Error(
        `the fixture exited: ${await new Response(child.stderr).text()}`,
      );
    }
    text += new TextDecoder().decode(value);
  }
  reader.releaseLock();
  const line = text.split("\n")[0]!;
  expect(line).toStartWith("LISTENING ");
  return line.slice("LISTENING ".length);
}

/** A worker on `target`, its probes off, closed after the test. */
function worker(target: Record<string, unknown>, secret: string = SECRET) {
  const jobs = new BunJobs({
    namespace: testNamespace("rtpy"),
    driver: new MemoryDriver(),
    logger: noopLogger,
  });
  cleanup.push(() => jobs.close({ timeout: 100 }));
  const w = jobs.remoteWorker(
    "media",
    {
      secret,
      health: { canary: false, readinessIntervalMs: 0 },
      ...target,
    } as never,
    { pollInterval: 5, maxBlock: 10, concurrency: 4 },
  );
  void w.run();
  cleanup.push(() => w.close({ force: true }));
  return jobs;
}

/** Adds a job and waits for it to settle; its record. */
async function settles(
  jobs: BunJobs,
  name: string,
  data: unknown,
  state: "completed" | "dead",
  options: { attempts?: number } = {},
) {
  const job = await jobs.queue("media").add(name, data, {
    attempts: options.attempts ?? 1,
  });
  await waitFor(
    async () => (await jobs.queue("media").getJob(job.id))?.state === state,
    {
      timeout: 8_000,
      message: async () =>
        `job never reached ${state}: ${JSON.stringify(await jobs.queue("media").getJob(job.id))}`,
    },
  );
  return (await jobs.queue("media").getJob(job.id))!;
}

/** Whether a job completes within `ms`. */
async function completesWithin(jobs: BunJobs, ms: number): Promise<boolean> {
  const job = await jobs.queue("media").add("echo", { n: 1 });
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if ((await jobs.queue("media").getJob(job.id))?.state === "completed") {
      return true;
    }
    await Bun.sleep(20);
  }
  return false;
}

describe.skipIf(PYTHON === null)("a Python tcp executor", () => {
  it("runs jobs over loopback TCP: a result, progress, and a failure", async () => {
    const url = await python(["--tcp", "127.0.0.1:0"]);
    expect(url).toStartWith("tcp://127.0.0.1:");
    const jobs = worker({ url });
    const echoed = await settles(jobs, "echo", { a: [1, "two"] }, "completed");
    expect(echoed.returnValue).toEqual({ a: [1, "two"] });
    const progressed = await settles(jobs, "progress", {}, "completed");
    expect(progressed.returnValue).toBe("done");
    expect(progressed.progress).toBe(75);
    // One attempt, so the failure is final: dead.
    const failed = await settles(
      jobs,
      "fail",
      { message: "no such image" },
      "dead",
    );
    expect(failed.failedReason).toMatchObject({
      name: "RuntimeError",
      message: "no such image",
    });
  }, 20_000);

  it("runs several jobs at once on one session", async () => {
    const url = await python(["--tcp", "127.0.0.1:0"]);
    const jobs = worker({ url });
    const started = Date.now();
    const added = await Promise.all(
      Array.from({ length: 4 }, () =>
        jobs.queue("media").add("sleep", { ms: 400 }),
      ),
    );
    await waitFor(
      async () => {
        const states = await Promise.all(
          added.map(
            async (job) => (await jobs.queue("media").getJob(job.id))?.state,
          ),
        );
        return states.every((state) => state === "completed");
      },
      { timeout: 8_000, message: "the four jobs never completed" },
    );
    // Four 400 ms jobs in well under 4 × 400 ms: they ran side by side.
    expect(Date.now() - started).toBeLessThan(1_500);
  }, 10_000);

  it("runs jobs over a Unix socket", async () => {
    const url = await python(["--unix", join(dir, `py-${Date.now()}.sock`)]);
    const jobs = worker({ url });
    const echoed = await settles(jobs, "echo", "over unix", "completed");
    expect(echoed.returnValue).toBe("over unix");
  });

  it("runs jobs over TLS, ALPN bun-jobs/1, with the CA pinned", async () => {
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
      join(dir, "py.key"),
      "-out",
      join(dir, "py.pem"),
    ]);
    if (made.exitCode !== 0) {
      console.warn("SKIP the Python tcp+tls test: openssl is not available");
      return;
    }
    const url = await python([
      "--tcp",
      "127.0.0.1:0",
      "--cert",
      join(dir, "py.pem"),
      "--key",
      join(dir, "py.key"),
    ]);
    expect(url).toStartWith("tcp+tls://");
    const jobs = worker({
      url,
      tls: {
        ca: readFileSync(join(dir, "py.pem"), "utf8"),
        serverName: "executor.test",
      },
    });
    const echoed = await settles(jobs, "echo", "over tls", "completed");
    expect(echoed.returnValue).toBe("over tls");
  });

  it("a rotation list: the executor holds [new, old], the worker the old one", async () => {
    const url = await python(
      ["--tcp", "127.0.0.1:0"],
      `fresh-secret-0123456789abcdefghijklmn,${SECRET}`,
    );
    const jobs = worker({ url });
    expect(await completesWithin(jobs, 8_000)).toBe(true);
  });

  it("runs nothing for a worker with another secret (the control: the right one runs)", async () => {
    const url = await python(["--tcp", "127.0.0.1:0"]);
    const wrong = worker({ url }, "another-secret-0123456789abcdefghijk");
    const right = worker({ url });
    expect(await completesWithin(right, 8_000)).toBe(true);
    expect(await completesWithin(wrong, 600)).toBe(false);
  });

  const lan = Object.values(networkInterfaces())
    .flat()
    .find((entry) => entry?.family === "IPv4" && !entry.internal)?.address;
  it.skipIf(lan === undefined)(
    "is refused over plain TCP to a non-loopback address: the worker asks for sealing, which it cannot give",
    async () => {
      const url = await python(["--tcp", `${lan}:0`]);
      const jobs = worker({ url });
      expect(await completesWithin(jobs, 800)).toBe(false);
    },
  );
});
