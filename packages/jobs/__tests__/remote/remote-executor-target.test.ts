import type { RemoteExecutor, RemoteExecutorTarget } from "../../lib/remote";
import type { RemoteExecutorFileTarget } from "../../lib/remote/host/target";
import type { FakeEngine } from "../helpers/fakeEngine";
import { join } from "node:path";
import { createTestLogger, noopLogger } from "@bunnery/common";
import { afterEach, describe, expect, it } from "bun:test";
import { createRemoteExecutor, REMOTE_CANARY_JOB } from "../../lib/remote";
import { remoteExecutorTarget } from "../../lib/remote/host/target";
import {
  ConfigError,
  IsolationUnavailableError,
} from "../../lib/shared/errors";
import { installFakeEngine } from "../helpers/fakeEngine";
import {
  invoke,
  job,
  nextId,
  read,
  SECRET,
  signedGet,
  signedPost,
} from "../helpers/remoteExecutor";

/**
 * An executor's `target`: every job runs somewhere other than the
 * executor's own process. First the option itself, over a plain
 * `{ names, run }`; then `remoteExecutorTarget()`, which runs a processor
 * file in a child process, a `Worker` or (on a fake engine here, a real one
 * in `remote-executor-target-docker.test.ts`) a fresh container per attempt.
 */

const URL_ = "http://executor.test/bun-jobs";
const PROCESSOR = join(import.meta.dir, "fixtures", "target-processor.ts");

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await Promise.resolve(cleanup()).catch(() => undefined);
  }
}, 30_000);

/** Sends one invoke of `jobs` and answers its outcomes. */
async function run(
  executor: RemoteExecutor,
  jobs: ReturnType<typeof job>[],
  overrides: Parameters<typeof invoke>[1] = {},
) {
  const answer = await read(
    await executor(await signedPost(URL_, invoke(jobs, overrides))),
  );
  expect(answer.status).toBe(200);
  return answer.body.outcomes as Record<string, any>[];
}

/** A target built for one test, closed after it. */
function fileTarget(
  options: Parameters<typeof remoteExecutorTarget>[0],
): RemoteExecutorFileTarget {
  const target = remoteExecutorTarget({ logger: noopLogger, ...options });
  cleanups.push(() => target.close({ force: true }));
  return target;
}

describe("createRemoteExecutor({ target })", () => {
  it("runs every job through the target, and advertises its names", async () => {
    const seen: string[] = [];
    const executor = createRemoteExecutor({
      secret: SECRET,
      maxBatch: 2,
      target: {
        names: ["resize", "crop"],
        run: async (remote, ctx) => {
          seen.push(`${remote.name}:${ctx.attempt}`);
          await remote.log(`ran ${remote.name}`);
          return { name: remote.name, data: remote.data };
        },
      },
    });
    const handshake = await read(await executor(await signedGet(URL_)));
    expect(handshake.body.names).toEqual(["resize", "crop"]);

    const [resized, other] = await run(
      executor,
      [job({ name: "resize", data: 3 }), job({ name: "rotate" })],
      {},
    );
    expect(resized).toMatchObject({
      op: "result",
      status: "completed",
      result: { name: "resize", data: 3 },
      logs: [{ line: "ran resize" }],
    });
    // A name the target does not list never reaches it.
    expect(other).toMatchObject({ op: "fail", status: "handler-not-found" });
    expect(seen).toEqual(["resize:1"]);
  });

  it('runs any name under "*", and the canary stays the executor\'s', async () => {
    const executor = createRemoteExecutor({
      secret: SECRET,
      maxBatch: 2,
      target: { names: ["*"], run: async (remote) => remote.name },
    });
    const outcomes = await run(executor, [
      job({ name: "anything" }),
      job({ name: REMOTE_CANARY_JOB, data: { nonce: "n1" } }),
    ]);
    expect(outcomes[0]).toMatchObject({ result: "anything" });
    expect(outcomes[1]).toMatchObject({ status: "completed" });
    expect(outcomes[1]?.result).not.toBe(REMOTE_CANARY_JOB);
  });

  it("calls a target written as a class with its own this", async () => {
    class Target implements RemoteExecutorTarget {
      readonly names = ["one"];
      readonly prefix = "from the class";
      // eslint-disable-next-line ts/explicit-module-boundary-types -- a test double
      async run() {
        return this.prefix;
      }
    }
    const executor = createRemoteExecutor({
      secret: SECRET,
      target: new Target(),
    });
    const [outcome] = await run(executor, [job({ name: "one" })]);
    expect(outcome).toMatchObject({ result: "from the class" });
  });

  it("refuses handlers and a target together, and a malformed target", () => {
    const target = { names: ["a"], run: async () => 1 };
    const refused = (options: unknown) => () =>
      createRemoteExecutor(
        options as Parameters<typeof createRemoteExecutor>[0],
      );
    expect(
      refused({ secret: SECRET, handlers: { a: async () => 1 }, target }),
    ).toThrow(
      new ConfigError(
        "createRemoteExecutor(): give handlers or target, not both: a target runs every job it names, and a name may run in one place only",
      ),
    );
    expect(refused({ secret: SECRET, target: { names: ["a"] } })).toThrow(
      "createRemoteExecutor(): target must be { names, run }, as remoteExecutorTarget() builds",
    );
    expect(refused({ secret: SECRET, target: null })).toThrow(
      "target must be { names, run }",
    );
    for (const names of [undefined, [], "a"]) {
      expect(
        refused({ secret: SECRET, target: { names, run: target.run } }),
      ).toThrow(
        "createRemoteExecutor(): target.names must be a non-empty list of job names",
      );
    }
    expect(
      refused({
        secret: SECRET,
        target: { names: ["", "b"], run: target.run },
      }),
    ).toThrow(
      "createRemoteExecutor(): every name in target.names must be a non-empty string",
    );
    expect(
      refused({
        secret: SECRET,
        target: { names: [REMOTE_CANARY_JOB], run: target.run },
      }),
    ).toThrow(`"${REMOTE_CANARY_JOB}" is reserved for the built-in canary`);
  });

  it("without a target, missing handlers is refused as before", () => {
    expect(() =>
      createRemoteExecutor({ secret: SECRET } as unknown as Parameters<
        typeof createRemoteExecutor
      >[0]),
    ).toThrow(
      "createRemoteExecutor(): handlers must be an object of job name to function",
    );
  });
});

describe("remoteExecutorTarget(): what it refuses", () => {
  const refused = (options: unknown) => () =>
    remoteExecutorTarget(options as Parameters<typeof remoteExecutorTarget>[0]);

  it("refuses the in-process kind, a factory, a function and a missing processor", () => {
    expect(refused({ target: "in-process", processor: PROCESSOR })).toThrow(
      'remoteExecutorTarget(): target "in-process" is not accepted: give createRemoteExecutor() handlers to run jobs in its own process',
    );
    expect(
      refused({ target: { kind: "in-process" }, processor: PROCESSOR }),
    ).toThrow('target "in-process" is not accepted');
    expect(refused({ target: () => ({}), processor: PROCESSOR })).toThrow(
      "remoteExecutorTarget(): a target factory is not accepted: supply your own { names, run } to createRemoteExecutor() instead",
    );
    expect(
      refused({ target: "child-process", processor: async () => 1 }),
    ).toThrow(
      "remoteExecutorTarget(): processor must be a processor file's path or URL: a function cannot be sent to another process or container",
    );
    expect(refused({ target: "child-process" })).toThrow(
      "remoteExecutorTarget(): processor is required: a processor file's path or URL (a container target may name its path in the image instead)",
    );
    expect(refused({ processor: PROCESSOR })).toThrow(
      'remoteExecutorTarget(): target is required: { kind: "container", image }, "child-process" or "worker-thread"',
    );
    expect(refused(null)).toThrow(
      "remoteExecutorTarget() takes an options object",
    );
  });

  it("refuses bad names", () => {
    const base = { target: "child-process", processor: PROCESSOR };
    expect(refused({ ...base, names: [] })).toThrow(
      "remoteExecutorTarget(): names must be a non-empty list of job names",
    );
    expect(refused({ ...base, names: ["a", 1] })).toThrow(
      "remoteExecutorTarget(): every name must be a non-empty string",
    );
    expect(refused({ ...base, names: [REMOTE_CANARY_JOB] })).toThrow(
      `remoteExecutorTarget(): "${REMOTE_CANARY_JOB}" is reserved for the built-in canary`,
    );
  });

  it("validates the target as a worker does, with the worker's messages", () => {
    expect(refused({ target: "spawn", processor: PROCESSOR })).toThrow(
      'target must be "in-process", "worker-thread" or "child-process", not "spawn"',
    );
    expect(
      refused({
        target: { kind: "worker-thread", spawn: {} },
        processor: PROCESSOR,
      }),
    ).toThrow('target { kind: "worker-thread" } does not take spawn');
    expect(
      refused({ target: { kind: "container" }, processor: PROCESSOR }),
    ).toThrow(ConfigError);
    expect(
      refused({ target: "child-process", processor: "./nope.ts" }),
    ).toThrow('Cannot resolve the processor file "./nope.ts"');
  });

  it("names every name by default, and its own id, kind and file", () => {
    const target = fileTarget({
      target: "child-process",
      processor: PROCESSOR,
    });
    expect(target.names).toEqual(["*"]);
    expect(target.kind).toBe("child-process");
    expect(target.file).toBe(PROCESSOR);
    expect(target.id).toMatch(/^remote-executor-[0-9a-f-]{36}$/);
    expect(
      fileTarget({ target: "child-process", processor: PROCESSOR }).id,
    ).not.toBe(target.id);
  });
});

for (const kind of ["child-process", "worker-thread"] as const) {
  describe(`remoteExecutorTarget({ target: "${kind}" }) behind an executor`, () => {
    it("runs the processor file off the executor's thread, its log and progress in the outcome", async () => {
      const target = fileTarget({ target: kind, processor: PROCESSOR });
      const executor = createRemoteExecutor({ secret: SECRET, target });
      const sent = job({
        name: "echo",
        data: { n: 1 },
        attempt: 2,
        maxAttempts: 3,
        parent: { queue: "parents", id: "p1" },
      });
      const [outcome] = await run(executor, [sent], {
        namespace: "tenant-a",
        queue: "images",
      });
      expect(outcome).toMatchObject({
        op: "result",
        status: "completed",
        progress: 50,
        result: {
          data: { n: 1 },
          // Its own queue, though one target serves every queue.
          queue: { ns: "tenant-a", queue: "images" },
          attemptsMade: 2,
          maxAttempts: 3,
          parent: { queue: "parents", id: "p1" },
          workerId: target.id,
          attempt: 2,
          mode: kind,
          lockHeld: true,
        },
      });
      expect(outcome?.logs?.map((log: { line: string }) => log.line)).toContain(
        'echo {"n":1}',
      );
      if (kind === "child-process") {
        expect(outcome?.result.pid).not.toBe(process.pid);
      }

      // Another queue gets its own view of where the job belongs.
      const [second] = await run(executor, [job({ name: "echo" })], {
        namespace: "tenant-b",
        queue: "pdfs",
      });
      expect(second?.result.queue).toEqual({ ns: "tenant-b", queue: "pdfs" });
    }, 30_000);

    it("answers a processor's errors as a handler's: fatal by name, the rest retryable", async () => {
      const target = fileTarget({ target: kind, processor: PROCESSOR });
      const executor = createRemoteExecutor({
        secret: SECRET,
        maxBatch: 3,
        target,
      });
      const [fatal, boom, children] = await run(executor, [
        job({ name: "fatal" }),
        job({ name: "boom" }),
        job({ name: "children" }),
      ]);
      expect(fatal).toMatchObject({
        status: "failed-fatal",
        error: {
          name: "UnrecoverableJobError",
          message: "never going to work",
        },
      });
      expect(boom).toMatchObject({
        status: "failed",
        error: {
          message: "upstream returned 503",
          code: "UPSTREAM_UNAVAILABLE",
        },
      });
      // The executor holds no driver, so a flow's children cannot be read.
      expect(children).toMatchObject({
        status: "failed",
        error: {
          message:
            "job.getChildrenValues() is not available on a remote executor: the gateway holds the driver",
        },
      });
    }, 30_000);

    it("stops the run on a cancel, and holds the slot until it has stopped", async () => {
      const target = fileTarget({
        target: { kind, closeTimeout: 300 },
        processor: PROCESSOR,
      });
      const executor = createRemoteExecutor({
        secret: SECRET,
        maxConcurrency: 1,
        target,
      });
      const hang = job({ name: "stubborn" });
      const pending = run(executor, [hang]);
      // Wait until it is running, then cancel it.
      for (let i = 0; i < 200; i++) {
        const status = await read(
          await executor(
            await signedPost(URL_, {
              v: 1,
              op: "status",
              id: nextId("st"),
              jobs: [
                { queue: { ns: "ns", queue: "q" }, job: hang.id, attempt: 1 },
              ],
            }),
          ),
        );
        if (status.body.jobs[0].state === "running") {
          break;
        }
        await Bun.sleep(10);
      }
      const cancelled = await read(
        await executor(
          await signedPost(URL_, {
            v: 1,
            op: "cancel",
            id: nextId("c"),
            jobs: [
              { queue: { ns: "ns", queue: "q" }, job: hang.id, attempt: 1 },
            ],
          }),
        ),
      );
      expect(cancelled.body.jobs[0].cancelled).toBe(true);
      const [outcome] = await pending;
      expect(outcome).toMatchObject({
        status: "failed",
        error: { name: "AbortError" },
      });
      // Answered at the cancel; the slot frees once the stubborn run is killed.
      let freed = false;
      for (let i = 0; i < 300 && !freed; i++) {
        const [next] = await run(executor, [job({ name: "echo" })]);
        freed = next?.op === "result";
        if (!freed) {
          expect(next).toMatchObject({ op: "rejected", code: "BUSY" });
          await Bun.sleep(20);
        }
      }
      expect(freed).toBe(true);
    }, 30_000);

    it("runs only its names, and refuses every run once closed", async () => {
      const target = fileTarget({
        target: kind,
        processor: PROCESSOR,
        names: ["echo"],
      });
      const executor = createRemoteExecutor({
        secret: SECRET,
        maxBatch: 2,
        target,
      });
      const [echo, fatal] = await run(executor, [
        job({ name: "echo" }),
        job({ name: "fatal" }),
      ]);
      expect(echo).toMatchObject({ status: "completed" });
      expect(fatal).toMatchObject({ status: "handler-not-found" });

      await target.close();
      const [after] = await run(executor, [job({ name: "echo" })]);
      expect(after).toMatchObject({
        status: "failed",
        error: { message: `The ${kind} target ${target.id} is closed` },
      });
    }, 30_000);
  });
}

describe('remoteExecutorTarget({ target: { kind: "container" } }), on a fake engine', () => {
  /** A fake engine for one test, with the test image present. */
  function engine(
    config: Parameters<typeof installFakeEngine>[0] = {},
  ): FakeEngine {
    const fake = installFakeEngine({ images: ["fake/bun:1"], ...config });
    cleanups.push(() => fake.uninstall());
    return fake;
  }

  it("runs each attempt in its own container, its output in the outcome's log", async () => {
    const fake = engine();
    const target = fileTarget({
      target: { kind: "container", image: "fake/bun:1", closeTimeout: 1000 },
      processor: PROCESSOR,
    });
    expect(target.kind).toBe("container");
    const executor = createRemoteExecutor({
      secret: SECRET,
      maxBatch: 2,
      target,
    });
    const outcomes = await run(executor, [
      job({ name: "echo", data: 1 }),
      job({ name: "echo", data: 2 }),
    ]);
    for (const [index, outcome] of outcomes.entries()) {
      expect(outcome).toMatchObject({
        status: "completed",
        progress: 50,
        result: { data: index + 1, mode: "container", workerId: target.id },
      });
      const lines = outcome.logs.map((log: { line: string }) => log.line);
      expect(lines).toContain("stdout from the target");
      expect(lines).toContain(`echo ${index + 1}`);
    }
    // The start-up probe once, then one container per attempt, each labelled
    // with this target's key, and none left behind.
    const runs = fake.callsOf("run").length + fake.callsOf("create").length;
    expect(runs).toBeGreaterThanOrEqual(3);
    expect(JSON.stringify(fake.calls())).toContain(
      `bun-jobs.worker-key=${target.id}`,
    );
    expect(fake.containers()).toEqual([]);
    const probes = () =>
      fake.calls().filter((call) => call.args.join(" ").includes("probe"))
        .length;
    const before = probes();
    await run(executor, [job({ name: "echo" })]);
    expect(probes()).toBe(before);
  }, 60_000);

  it("stops a container that outlives its attempt's time, and frees the slot once it is gone", async () => {
    const fake = engine();
    const target = fileTarget({
      target: { kind: "container", image: "fake/bun:1", closeTimeout: 300 },
      processor: PROCESSOR,
    });
    const executor = createRemoteExecutor({
      secret: SECRET,
      maxConcurrency: 1,
      maxDurationMs: 1500,
      target,
    });
    const [outcome] = await run(executor, [job({ name: "stubborn" })]);
    expect(outcome).toMatchObject({
      status: "failed",
      error: { name: "JobTimeoutError" },
    });
    let freed = false;
    for (let i = 0; i < 400 && !freed; i++) {
      const [next] = await run(executor, [job({ name: "echo" })]);
      freed = next?.op === "result";
      if (!freed) {
        await Bun.sleep(25);
      }
    }
    expect(freed).toBe(true);
    expect(fake.containers()).toEqual([]);
  }, 60_000);

  it("starts nothing once closed, not even the start-up probe", async () => {
    const fake = engine();
    const target = fileTarget({
      target: { kind: "container", image: "fake/bun:1" },
      processor: PROCESSOR,
    });
    await target.close();
    const executor = createRemoteExecutor({ secret: SECRET, target });
    const [outcome] = await run(executor, [job({ name: "echo" })]);
    expect(outcome).toMatchObject({
      status: "failed",
      error: { message: `The container target ${target.id} is closed` },
    });
    expect(fake.calls()).toEqual([]);
  }, 30_000);

  it("fails an attempt with IsolationUnavailableError while the engine cannot run it, and checks again next time", async () => {
    engine({ images: [] });
    const { logger } = createTestLogger();
    const target = fileTarget({
      target: {
        kind: "container",
        image: "fake/bun:1",
        pull: "never",
        closeTimeout: 1000,
      },
      processor: PROCESSOR,
      logger,
    });
    await expect(target.prepare()).rejects.toBeInstanceOf(
      IsolationUnavailableError,
    );
    const executor = createRemoteExecutor({ secret: SECRET, target });
    const [outcome] = await run(executor, [job({ name: "echo" })]);
    // Retryable: another executor, or this one once fixed, can run it.
    expect(outcome).toMatchObject({
      status: "failed",
      error: { name: "IsolationUnavailableError" },
    });
  }, 60_000);
});
