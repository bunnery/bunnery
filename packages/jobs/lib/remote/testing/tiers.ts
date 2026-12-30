import type { BunQueue } from "../../queue/BunQueue";
import type { RemoteInvokeJob } from "../types";
import type { ProtocolClient, ReadAnswer } from "./client";
import type { JsonObject } from "./json";
import type {
  ConformanceBinding,
  ConformanceContext,
  ExecutorCheck,
} from "./run";
import type { SpawnedExecutor } from "./spawn";
import { verifyEnvelope } from "../signing";
import { STREAM_ACCEPT } from "../protocol/http-stream";
import {
  get,
  invokeEnvelope,
  invokeJob,
  post,
  protocolClient,
  read,
  readStream,
} from "./client";
import {
  itemsOf,
  memberOf,
  objectsAt,
  readJson,
  readString,
  stringOf,
} from "./json";
import { CheckFailed, expectThat } from "./run";

/**
 * The checks beyond the wire, in three tiers, each turned on by what the
 * caller gives `conformRemoteExecutor`: `handlers` (job names that follow
 * the executors' contract), `process` (the executor's process, to signal
 * and to start again with other settings) and `e2e` (a real remote worker
 * in front of it). Internal to `./remote/testing`.
 *
 * The process tier starts other instances through `process.spawn(env)`,
 * with settings named as the reference executors read them:
 * `EXECUTOR_SECRET` (a comma list for rotation), `EXECUTOR_MAX_CONCURRENCY`,
 * `EXECUTOR_HEARTBEAT_MS` and `EXECUTOR_DRAIN_GRACE_MS`. The kit stops
 * every instance it started when the check ends.
 */

/** The queue the kit's status and cancel envelopes name, as its invokes do. */
const QUEUE = Object.freeze({ ns: "conformance", queue: "conformance" });

/** Polls `test` every 25 ms until it holds or `ms` pass; throws `detail` then. */
async function until(
  test: () => boolean | Promise<boolean>,
  ms: number,
  detail: string,
): Promise<void> {
  const deadline = Date.now() + ms;
  while (!(await test())) {
    if (Date.now() > deadline) {
      throw new CheckFailed(detail);
    }
    await Bun.sleep(25);
  }
}

/** A handler name the caller gave, or a failure naming the option. */
function handler(
  context: ConformanceContext,
  name: keyof NonNullable<ConformanceContext["handlers"]>,
): string {
  const given = context.handlers?.[name];
  if (given === undefined) {
    throw new CheckFailed(`needs the handlers.${name} option`);
  }
  return given;
}

/** The caller's process tier, or a failure naming the option. */
function processOf(
  context: ConformanceContext,
): NonNullable<ConformanceContext["process"]> {
  if (context.process === undefined) {
    throw new CheckFailed("needs the process option");
  }
  return context.process;
}

/**
 * Marks `promise` as handled while keeping its rejection for whoever awaits
 * it: a check that fails before awaiting it leaves no unhandled rejection.
 */
function later<T>(promise: Promise<T>): Promise<T> {
  promise.catch(() => undefined);
  return promise;
}

/** Sends a signed invoke of `jobs` through `client` and reads its answer. */
async function invokeVia(
  client: ProtocolClient,
  jobs: readonly RemoteInvokeJob[],
): Promise<{ answer: ReadAnswer; outcomes: readonly Outcome[] }> {
  const envelope = invokeEnvelope(client, jobs);
  const answer = await read(
    client,
    await client.send(await post(client, envelope)),
  );
  return { answer, outcomes: objectsAt(readJson(answer.body), "outcomes") };
}

/** An outcome as the checks read it: every member may be missing or wrong. */
type Outcome = JsonObject;

/** The one outcome of a one-job invoke. */
async function outcomeOf(
  client: ProtocolClient,
  job: RemoteInvokeJob,
): Promise<Outcome> {
  const { answer, outcomes } = await invokeVia(client, [job]);
  expectThat(
    answer.status === 200 && answer.signed && outcomes.length === 1,
    () =>
      `an invoke of ${job.name} answered HTTP ${answer.status}: ${answer.text.slice(0, 200)}`,
  );
  const [only = {}] = outcomes;
  return only;
}

/** The state `status` reports for `job`'s first attempt. */
async function stateOf(client: ProtocolClient, job: string): Promise<string> {
  const answer = await read(
    client,
    await client.send(
      await post(client, {
        v: 1,
        op: "status",
        id: client.id("st"),
        jobs: [{ queue: QUEUE, job, attempt: 1 }],
      }),
    ),
  );
  const [first] = objectsAt(readJson(answer.body), "jobs");
  return stringOf(memberOf(first, "state")) ?? `HTTP ${answer.status}`;
}

/**
 * Waits until `job` has started: by the process's `{"ran"}` line when the
 * kit has it, else by `status` answering `running`.
 */
async function started(
  context: ConformanceContext,
  client: ProtocolClient,
  job: string,
  executor?: SpawnedExecutor,
): Promise<void> {
  const spawned = executor ?? context.process?.executor;
  if (spawned !== undefined) {
    await until(
      () => spawned.ran.some((entry) => entry.job === job),
      10_000,
      `the executor never reported starting job ${job}`,
    );
    return;
  }
  if (context.handshake?.features.includes("attempt-status") === true) {
    await until(
      async () => (await stateOf(client, job)) === "running",
      10_000,
      `status never reported job ${job} running`,
    );
    return;
  }
  await Bun.sleep(300);
}

/** How many times the process reported starting `job`, when the kit has it. */
function runsOf(context: ConformanceContext, job: string): number | undefined {
  return context.process?.executor.ran.filter((entry) => entry.job === job)
    .length;
}

/**
 * Starts another instance with `env`, hands it to `use` with a client of
 * its own, and stops it after, whatever `use` did.
 */
async function withInstance<T>(
  context: ConformanceContext,
  env: Record<string, string>,
  use: (instance: SpawnedExecutor, client: ProtocolClient) => Promise<T>,
): Promise<T> {
  const instance = await processOf(context).spawn(env);
  try {
    return await use(
      instance,
      protocolClient({
        url: instance.url,
        secret: context.client.secret,
        fetch: (request) => fetch(request),
        timeoutMs: 15_000,
      }),
    );
  } finally {
    await instance.kill();
  }
}

/** The handlers tier. */
const handlerChecks: ExecutorCheck[] = [
  {
    id: "executor.handlers.progress-and-logs",
    level: "must",
    after: ["executor.invoke.completed"],
    needs: ["handlers.progress"],
    async run(context) {
      const outcome = await outcomeOf(
        context.client,
        invokeJob(context.client, handler(context, "progress"), null),
      );
      expectThat(
        outcome.op === "result" &&
          outcome.status === "completed" &&
          outcome.progress === 50 &&
          memberOf(outcome.result, "done") === true,
        () =>
          `the progress job answered ${JSON.stringify(outcome)}, not a result with progress 50 and {"done":true}`,
      );
      const logs = itemsOf(outcome.logs);
      expectThat(
        logs.length === 1 &&
          memberOf(logs[0], "line") === "half way" &&
          typeof memberOf(logs[0], "at") === "number",
        () =>
          `its logs are ${JSON.stringify(outcome.logs)}, not one "half way" line with a time`,
      );
    },
  },
  {
    id: "executor.handlers.fail",
    level: "must",
    after: ["executor.invoke.completed"],
    needs: ["handlers.fail"],
    async run(context) {
      const outcome = await outcomeOf(
        context.client,
        invokeJob(context.client, handler(context, "fail"), {
          message: "boom",
        }),
      );
      expectThat(
        outcome.op === "fail" &&
          outcome.status === "failed" &&
          memberOf(outcome.error, "message") === "boom" &&
          typeof memberOf(outcome.error, "name") === "string",
        () =>
          `a job failing with "boom" answered ${JSON.stringify(outcome)}, not a failed fail carrying its message and a name`,
      );
    },
  },
  {
    id: "executor.handlers.fatal",
    level: "must",
    after: ["executor.invoke.completed"],
    needs: ["handlers.fatal"],
    async run(context) {
      const outcome = await outcomeOf(
        context.client,
        invokeJob(context.client, handler(context, "fatal"), null),
      );
      expectThat(
        outcome.op === "fail" &&
          outcome.status === "failed-fatal" &&
          memberOf(outcome.error, "name") === "UnrecoverableJobError",
        () =>
          `an unrecoverable failure answered ${JSON.stringify(outcome)}, not failed-fatal UnrecoverableJobError`,
      );
    },
  },
  {
    id: "executor.time.timeout",
    level: "must",
    after: ["executor.invoke.completed"],
    needs: ["handlers.slow"],
    async run(context) {
      const begun = Date.now();
      const outcome = await outcomeOf(
        context.client,
        invokeJob(
          context.client,
          handler(context, "slow"),
          { ms: 10_000 },
          { timeoutMs: 300 },
        ),
      );
      const took = Date.now() - begun;
      expectThat(
        outcome.op === "fail" &&
          outcome.status === "failed" &&
          memberOf(outcome.error, "name") === "JobTimeoutError",
        () =>
          `a 10 s job with a 300 ms timeout answered ${JSON.stringify(outcome)}, not a JobTimeoutError`,
      );
      expectThat(
        took >= 250 && took < 5_000,
        () => `the timeout ended the attempt after ${took} ms, not about 300`,
      );
    },
  },
  {
    id: "executor.idempotency.join",
    level: "must",
    after: ["executor.idempotency.redelivery"],
    feature: "idempotency",
    needs: ["handlers.slow"],
    async run(context) {
      const job = invokeJob(context.client, handler(context, "slow"), {
        ms: 800,
      });
      const first = later(outcomeOf(context.client, job));
      await started(context, context.client, job.id);
      const again = await outcomeOf(context.client, { ...job, delivery: 2 });
      const original = await first;
      expectThat(
        again.op === "result" && original.op === "result",
        () =>
          `a redelivery while the attempt ran answered ${JSON.stringify(again)} (the first: ${JSON.stringify(original)}), not the attempt's result`,
      );
      const runs = runsOf(context, job.id);
      expectThat(
        runs === undefined || runs === 1,
        () => `the job ran ${runs} times: a redelivery while it runs joins it`,
      );
    },
  },
  {
    id: "executor.status.running",
    level: "must",
    after: ["executor.status.done-and-unknown"],
    feature: "attempt-status",
    needs: ["handlers.slow"],
    async run(context) {
      const job = invokeJob(context.client, handler(context, "slow"), {
        ms: 1_500,
      });
      const running = later(outcomeOf(context.client, job));
      try {
        if (context.process !== undefined) {
          await started(context, context.client, job.id);
          const state = await stateOf(context.client, job.id);
          expectThat(
            state === "running",
            () => `a running attempt's state is ${state}, not "running"`,
          );
        } else {
          await until(
            async () => (await stateOf(context.client, job.id)) === "running",
            1_200,
            "status never reported the slow job running while it ran",
          );
        }
      } finally {
        await running.catch(() => undefined);
      }
    },
  },
  {
    id: "executor.cancel.running",
    level: "must",
    after: ["executor.cancel.answers"],
    feature: "cancel",
    needs: ["handlers.slow"],
    async run(context) {
      const job = invokeJob(context.client, handler(context, "slow"), {
        ms: 30_000,
      });
      const running = later(outcomeOf(context.client, job));
      await started(context, context.client, job.id);
      const envelope = {
        v: 1,
        op: "cancel",
        id: context.client.id("c"),
        jobs: [{ queue: QUEUE, job: job.id, attempt: 1 }],
        reason: "cancelled",
      };
      const answer = await read(
        context.client,
        await context.client.send(await post(context.client, envelope)),
      );
      const body = readJson(answer.body);
      const [cancelled] = objectsAt(body, "jobs");
      expectThat(
        answer.signed &&
          memberOf(body, "op") === "cancel-result" &&
          memberOf(body, "id") === envelope.id &&
          memberOf(cancelled, "job") === job.id &&
          memberOf(cancelled, "cancelled") === true,
        () =>
          `cancelling a running attempt answered HTTP ${answer.status}: ${answer.text.slice(0, 200)}`,
      );
      const begun = Date.now();
      const outcome = await running;
      expectThat(
        outcome.op === "fail" && outcome.job === job.id,
        () =>
          `the cancelled attempt answered ${JSON.stringify(outcome)}, not a fail`,
      );
      expectThat(
        Date.now() - begun < 3_000,
        () =>
          `the cancelled attempt ended ${Date.now() - begun} ms after the cancel, not within 3 s`,
      );
    },
  },
  {
    id: "http-stream.stream.live",
    level: "must",
    after: ["http-stream.stream.answers"],
    feature: "progress-stream",
    needs: ["handlers.slow"],
    async run(context) {
      const envelope = invokeEnvelope(context.client, [
        invokeJob(context.client, handler(context, "slow"), {
          ms: 2_500,
          everyMs: 800,
        }),
      ]);
      const begun = Date.now();
      const response = await context.client.send(
        await post(context.client, envelope, {
          headers: { accept: STREAM_ACCEPT },
        }),
      );
      const opened = Date.now() - begun;
      const stream = await readStream(
        context.client,
        response,
        readString(envelope.id) ?? "",
      );
      const ended = Date.now() - begun;
      expectThat(
        opened < 800,
        () => `the stream opened after ${opened} ms, not at once`,
      );
      const progress = stream.frames.filter(
        (frame) => frame.message.op === "progress",
      );
      expectThat(
        progress.length >= 2,
        () =>
          `a job reporting progress every 800 ms for 2.5 s sent ${progress.length} progress frames`,
      );
      expectThat(
        ended > 2_000,
        () => `the stream ended after ${ended} ms, before the job did`,
      );
    },
  },
];

/** The process tier. */
const processChecks: ExecutorCheck[] = [
  {
    id: "executor.signing.rotation",
    level: "must",
    after: ["executor.signing.accepted"],
    needs: ["process"],
    async run(context) {
      const old = context.client.secret;
      const oldKey = typeof old === "string" ? old : old[0];
      const current = `conformance-rotated-${context.client.id("k")}`;
      await withInstance(
        context,
        { EXECUTOR_SECRET: `${current},${oldKey}` },
        async (_instance, client) => {
          const ping = { v: 1, op: "ping", id: client.id("p") };
          const response = await client.send(await post(client, ping));
          const text = await response.text();
          expectThat(
            response.status === 200,
            () =>
              `a request signed with the older key answered HTTP ${response.status}: ${text.slice(0, 200)}`,
          );
          const header = response.headers.get("bun-jobs-signature");
          const bytes = new TextEncoder().encode(text);
          const byCurrent = await verifyEnvelope(bytes, header, {
            direction: "response",
            secret: current,
          });
          const byOld = await verifyEnvelope(bytes, header, {
            direction: "response",
            secret: oldKey,
          });
          expectThat(
            byCurrent.ok && !byOld.ok,
            "the answer is not signed with the first key of the rotation list alone",
          );
        },
      );
    },
  },
  {
    id: "executor.invoke.capacity",
    level: "must",
    after: ["executor.invoke.completed"],
    needs: ["handlers.slow", "process"],
    async run(context) {
      const slow = handler(context, "slow");
      await withInstance(
        context,
        { EXECUTOR_MAX_CONCURRENCY: "1" },
        async (instance, client) => {
          const holding = invokeJob(client, slow, { ms: 3_000 });
          const held = later(invokeVia(client, [holding]));
          await started(context, client, holding.id, instance);
          const turned = await invokeVia(client, [
            invokeJob(client, context.echoName, null),
          ]);
          const [first] = turned.outcomes;
          expectThat(
            first?.op === "rejected" &&
              first.code === "BUSY" &&
              typeof first.retryAfterMs === "number" &&
              first.retryAfterMs > 0,
            () =>
              `a job beyond maxConcurrency answered ${JSON.stringify(first)}, not rejected BUSY with retryAfterMs`,
          );
          const ready = await read(
            client,
            await client.send(
              await get(client, { unsigned: true, path: "/readyz" }),
            ),
          );
          expectThat(
            ready.status === 503 &&
              memberOf(readJson(ready.body), "reason") === "busy",
            () =>
              `/readyz at capacity answered HTTP ${ready.status}: ${ready.text}`,
          );
          await held.catch(() => undefined);
        },
      );
    },
  },
  {
    id: "executor.process.drain-sigterm",
    level: "must",
    after: ["executor.invoke.completed"],
    needs: ["handlers.slow", "process"],
    async run(context) {
      const slow = handler(context, "slow");
      await withInstance(
        context,
        { EXECUTOR_DRAIN_GRACE_MS: "5000" },
        async (instance, client) => {
          const holding = invokeJob(client, slow, { ms: 1_500 });
          const held = later(invokeVia(client, [holding]));
          await started(context, client, holding.id, instance);
          await instance.stop();
          const readyz = async () =>
            await read(
              client,
              await client.send(
                await get(client, { unsigned: true, path: "/readyz" }),
              ),
            );
          await until(
            async () => (await readyz()).status === 503,
            2_000,
            "/readyz never answered 503 after SIGTERM",
          );
          const ready = await readyz();
          expectThat(
            memberOf(readJson(ready.body), "reason") === "draining",
            () => `/readyz while draining answered ${ready.text}`,
          );
          const turned = await invokeVia(client, [
            invokeJob(client, context.echoName, null),
          ]);
          const [refused] = turned.outcomes;
          expectThat(
            refused?.op === "rejected" && refused.code === "DRAINING",
            () =>
              `a job sent while draining answered ${JSON.stringify(refused)}, not rejected DRAINING`,
          );
          const [answered] = (await held).outcomes;
          expectThat(
            answered?.op === "result",
            () =>
              `the attempt running at SIGTERM answered ${JSON.stringify(answered)}, not its result`,
          );
          const code = await Promise.race([
            instance.exited,
            Bun.sleep(8_000).then(() => "still running"),
          ]);
          expectThat(
            code === 0,
            () => `once drained the process exited ${String(code)}, not 0`,
          );
        },
      );
    },
  },
  {
    id: "http-stream.process.frozen",
    level: "must",
    after: ["http-stream.stream.answers"],
    feature: "progress-stream",
    needs: ["handlers.slow", "process"],
    async run(context) {
      const slow = handler(context, "slow");
      const keepalive = 1_000;
      const silence = 2_000;
      await withInstance(
        context,
        { EXECUTOR_HEARTBEAT_MS: String(keepalive) },
        async (instance) => {
          await worker(
            context,
            instance.url,
            "http-stream",
            async (queue) => {
              const added = await queue.add(
                slow,
                { ms: 60_000 },
                { attempts: 1 },
              );
              await started(context, context.client, added.id, instance);
              await Bun.sleep(300);
              const frozenAt = Date.now();
              await instance.freeze();
              try {
                await until(
                  async () => (await queue.getJob(added.id))?.state === "dead",
                  silence + keepalive + 5_000,
                  "the worker never found the frozen executor's attempt lost",
                );
                const record = await queue.getJob(added.id);
                expectThat(
                  record?.failedReason?.name === "RemoteAttemptLostError",
                  () =>
                    `the frozen attempt failed with ${String(record?.failedReason?.name)}, not RemoteAttemptLostError`,
                );
                const took = (record?.finishedOn ?? Date.now()) - frozenAt;
                expectThat(
                  took < silence + keepalive + 1_500,
                  () =>
                    `the attempt was found lost ${took} ms after the freeze, past the liveness budget`,
                );
              } finally {
                await instance.thaw();
              }
            },
            { keepaliveMs: keepalive, silenceMs: silence },
          );
        },
      );
    },
  },
];

/** A queue, as the e2e checks use it: an untyped one. */
type E2eQueue = BunQueue;

/**
 * Runs `use` with a real remote worker on a memory driver in front of the
 * executor at `url` over `binding`, and closes it after.
 */
async function worker(
  context: ConformanceContext,
  url: string,
  binding: "http" | "http-stream",
  use: (queue: E2eQueue) => Promise<void>,
  liveness?: { keepaliveMs: number; silenceMs: number },
): Promise<void> {
  // Loaded on use: the package root is large, and only these checks need it.
  const { BunJobs, MemoryDriver } = await import("../../index");
  const jobs = new BunJobs({
    namespace: `conformance-${context.client.id("ns")}`,
    driver: new MemoryDriver(),
  });
  try {
    const remote = jobs.remoteWorker(
      "conformance",
      {
        url,
        secret:
          typeof context.client.secret === "string"
            ? context.client.secret
            : [...context.client.secret],
        binding,
        ...(liveness === undefined
          ? { health: { canaryIntervalMs: 0, readinessIntervalMs: 0 } }
          : {
              heartbeat: {
                keepaliveMs: liveness.keepaliveMs,
                livenessTimeoutMs: liveness.silenceMs,
                attemptSilenceMs: liveness.silenceMs,
              },
              transportRetry: { attempts: 2, maxDelay: 50 },
              health: { canary: false, readinessIntervalMs: 0 },
            }),
      },
      { pollInterval: 10, maxBlock: 20, lockDuration: 30_000 },
    );
    void remote.run();
    await use(jobs.queue("conformance"));
  } finally {
    await jobs.close();
  }
}

/** Data that round-trips only if nothing on the way re-encodes it. */
const AWKWARD = Object.freeze({
  text: "end to end ✓ ünïcödé \u2028",
  numbers: [0, -1, 1.5, 1e21],
  nested: { empty: {}, list: [], nothing: null },
});

/** A real remote worker over `binding` runs the echo job, and the handlers given. */
async function endToEnd(
  context: ConformanceContext,
  binding: "http" | "http-stream",
): Promise<string> {
  const done: string[] = [];
  await worker(context, context.client.url, binding, async (queue) => {
    const settled = async (id: string, state: string) => {
      await until(
        async () => (await queue.getJob(id))?.state === state,
        15_000,
        `job ${id} never reached ${state}: ${JSON.stringify(await queue.getJob(id))}`,
      );
      return (await queue.getJob(id))!;
    };
    const echo = await queue.add(context.echoName, AWKWARD, {
      timeout: 10_000,
    });
    const echoed = await settled(echo.id, "completed");
    expectThat(
      // The same JSON value: an object's members may come back in any order.
      Bun.deepEquals(echoed.returnValue, AWKWARD, true),
      () =>
        `the echo job completed with ${JSON.stringify(echoed.returnValue)}, not its data`,
    );
    done.push("echo");
    const names = context.handlers ?? {};
    if (names.progress !== undefined) {
      const added = await queue.add(names.progress, null, { timeout: 10_000 });
      const record = await settled(added.id, "completed");
      const logs = (await queue.getJobLogs(added.id)).logs;
      expectThat(
        record.progress === 50 && logs.includes("half way"),
        () =>
          `the progress job ended with progress ${JSON.stringify(record.progress)} and logs ${JSON.stringify(logs)}`,
      );
      done.push("progress");
    }
    if (names.fail !== undefined) {
      const added = await queue.add(
        names.fail,
        { message: "nope" },
        { attempts: 2, backoff: 0, timeout: 10_000 },
      );
      const record = await settled(added.id, "dead");
      expectThat(
        record.attemptsMade === 2 && record.failedReason?.message === "nope",
        () =>
          `a failing job with 2 attempts ended after ${String(record.attemptsMade)}, failing with ${JSON.stringify(record.failedReason)}`,
      );
      done.push("fail, retried");
    }
    if (names.fatal !== undefined) {
      const added = await queue.add(names.fatal, null, {
        attempts: 3,
        timeout: 10_000,
      });
      const record = await settled(added.id, "dead");
      expectThat(
        record.attemptsMade === 1,
        () =>
          `an unrecoverable failure was attempted ${String(record.attemptsMade)} times, not once`,
      );
      done.push("fatal, not retried");
    }
  });
  return done.join(", ");
}

/** The e2e tier. */
const e2eChecks: ExecutorCheck[] = [
  {
    id: "e2e.http",
    level: "must",
    after: ["executor.invoke.completed"],
    needs: ["e2e"],
    run: async (context) => await endToEnd(context, "http"),
  },
  {
    id: "e2e.http-stream",
    level: "must",
    after: ["http-stream.stream.answers"],
    feature: "progress-stream",
    needs: ["e2e"],
    run: async (context) => await endToEnd(context, "http-stream"),
  },
];

/** Every tier's checks, run after the bindings' own. */
export const tierChecks: ConformanceBinding = {
  binding: "tiers",
  checks: [...handlerChecks, ...processChecks, ...e2eChecks],
};
