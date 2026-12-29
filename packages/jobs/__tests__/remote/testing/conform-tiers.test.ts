/**
 * `conformRemoteExecutor`'s tiers beyond the wire: `handlers`, `process`
 * and `e2e`. The TypeScript executor with the executors' contract handlers
 * passes each, in process, over a socket and as a process; each tier's
 * checks are skipped, naming the option, without it; and a mutant broken
 * in one way fails the check that names it (the negative controls).
 */
import type { RemoteExecutor } from "../../../lib/remote";
import type { RemoteConformanceReport } from "../../../lib/remote/testing/report";
import type { SpawnedExecutor } from "../../../lib/remote/testing/spawn";
import process from "node:process";
import { describe, expect, it } from "bun:test";
import { createRemoteExecutor, signEnvelope } from "../../../lib/remote";
import { serveHttp } from "../../../lib/remote/serve/index";
import { conformRemoteExecutor } from "../../../lib/remote/testing/conform";
import { spawnExecutor } from "../../../lib/remote/testing/spawn";
import {
  CONTRACT_NAMES,
  contractHandlers,
} from "../../helpers/contractHandlers";
import { SECRET } from "../../helpers/remoteExecutor";

const URL_IN_PROCESS = "http://executor.test/jobs";
const FIXTURE = new URL(
  "../../fixtures/processes/contract-executor.ts",
  import.meta.url,
).pathname;

/** The TypeScript executor with the executors' contract handlers. */
function reference(): RemoteExecutor {
  return createRemoteExecutor({
    secret: SECRET,
    name: "reference",
    maxBatch: 4,
    handlers: contractHandlers(),
  });
}

/** Each check's status, by id, for the ids that match `pattern`. */
function statuses(
  report: RemoteConformanceReport,
  pattern: RegExp,
): Record<string, string> {
  return Object.fromEntries(
    report.checks
      .filter((check) => pattern.test(check.id))
      .map((check) => [check.id, check.status]),
  );
}

/** The checks that neither passed nor were skipped for want of `process` or `e2e`. */
function notPassed(report: RemoteConformanceReport): Record<string, string> {
  return Object.fromEntries(
    report.checks
      .filter(
        (check) =>
          check.status !== "pass" &&
          !(
            check.status === "skip" &&
            /^needs the `(?:process|e2e)`/.test(check.detail ?? "")
          ),
      )
      .map((check) => [check.id, check.status]),
  );
}

/** Re-signs a JSON answer after `change` rewrote its body. */
async function rewrite(
  response: Response,
  change: (body: Record<string, any>) => void,
): Promise<Response> {
  const body = (await response.json()) as Record<string, any>;
  change(body);
  const text = JSON.stringify(body);
  const headers = new Headers(response.headers);
  headers.set(
    "bun-jobs-signature",
    await signEnvelope(text, { direction: "response", secret: SECRET }),
  );
  return new Response(text, { status: response.status, headers });
}

/** Rewrites every outcome of a JSON invoke answer with `change`. */
function outcomes(
  executor: RemoteExecutor,
  change: (outcome: Record<string, any>) => void,
): (request: Request) => Promise<Response> {
  return async (request) => {
    const response = await executor(request);
    if (
      request.method !== "POST" ||
      !response.headers.get("content-type")?.startsWith("application/json")
    ) {
      return response;
    }
    return await rewrite(response, (body) => {
      for (const outcome of body.outcomes ?? []) {
        change(outcome);
      }
    });
  };
}

/** Runs the kit in process against `handler`, with the contract's handler names. */
function conform(
  handler: (request: Request) => Promise<Response>,
  extra: Partial<Parameters<typeof conformRemoteExecutor>[0]> = {},
) {
  return conformRemoteExecutor({
    url: URL_IN_PROCESS,
    secret: SECRET,
    echoName: "echo",
    fetch: handler,
    handlers: CONTRACT_NAMES,
    ...extra,
  });
}

/** Starts the contract executor as a process, with `env` added. */
async function spawnContract(
  env: Record<string, string> = {},
): Promise<SpawnedExecutor> {
  return await spawnExecutor({
    command: [process.execPath, FIXTURE],
    env: { EXECUTOR_SECRET: SECRET, ...env },
  });
}

describe("conformRemoteExecutor's tiers", () => {
  it("without the options, each tier's checks are skipped, naming the option", async () => {
    const report = await conform(reference(), { handlers: undefined });
    const skipped = report.checks.filter((check) =>
      check.detail?.startsWith("needs the `"),
    );
    expect(skipped.length).toBe(14);
    expect(
      Object.fromEntries(skipped.map((check) => [check.id, check.detail])),
    ).toMatchObject({
      "executor.handlers.progress-and-logs":
        "needs the `handlers.progress` option",
      "executor.handlers.fatal": "needs the `handlers.fatal` option",
      "executor.cancel.running": "needs the `handlers.slow` option",
      "executor.signing.rotation": "needs the `process` option",
      "executor.process.drain-sigterm":
        "needs the `handlers.slow` and `process` options",
      "e2e.http": "needs the `e2e` option",
    });
    expect(report.ok).toBe(true);
  });

  it("handlers, in process: every handlers check passes", async () => {
    const report = await conform(reference());
    expect(notPassed(report)).toEqual({});
    expect(
      Object.keys(
        statuses(
          report,
          /^executor\.(?:handlers\.|time\.timeout|idempotency\.join|status\.running|cancel\.running)|^http-stream\.stream\.live/,
        ),
      ),
    ).toEqual([
      "executor.handlers.progress-and-logs",
      "executor.handlers.fail",
      "executor.handlers.fatal",
      "executor.time.timeout",
      "executor.idempotency.join",
      "executor.status.running",
      "executor.cancel.running",
      "http-stream.stream.live",
    ]);
  }, 30_000);

  it("e2e, over a socket: a real remote worker runs every handler given, on http and http-stream", async () => {
    const server = serveHttp(reference(), {
      hostname: "127.0.0.1",
      port: 0,
      path: "/jobs",
    });
    try {
      const report = await conformRemoteExecutor({
        url: server.url.href,
        secret: SECRET,
        echoName: "echo",
        handlers: CONTRACT_NAMES,
        e2e: true,
        skip: [
          "executor.time.timeout",
          "executor.idempotency.join",
          "executor.status.running",
          "executor.cancel.running",
          "http-stream.stream.live",
        ],
      });
      const e2e = report.checks
        .filter((check) => check.id.startsWith("e2e."))
        .map((check) => [check.id, check.status, check.detail]);
      const ran = "echo, progress, fail, retried, fatal, not retried";
      expect(e2e).toEqual([
        ["e2e.http", "pass", ran],
        ["e2e.http-stream", "pass", ran],
      ]);
      expect(report.ok).toBe(true);
    } finally {
      await server.server.stop(true);
    }
  }, 60_000);

  it("process: the contract executor as a process passes every process check", async () => {
    const executor = await spawnContract();
    try {
      const report = await conformRemoteExecutor({
        url: executor.url,
        secret: SECRET,
        echoName: "echo",
        handlers: CONTRACT_NAMES,
        process: { executor, spawn: spawnContract },
      });
      expect(statuses(report, /process|rotation|capacity/)).toEqual({
        "executor.signing.rotation": "pass",
        "executor.invoke.capacity": "pass",
        "executor.process.drain-sigterm": "pass",
        "http-stream.process.frozen": "pass",
      });
      expect(report.ok, report.toMarkdown()).toBe(true);
    } finally {
      await executor.kill();
    }
  }, 90_000);
});

/** Handler-tier mutants: how each breaks the executor, and the check that must then fail. */
const HANDLER_MUTANTS: {
  name: string;
  mutate: (executor: RemoteExecutor) => (request: Request) => Promise<Response>;
  fails: string;
}[] = [
  {
    name: "drops a job's logs",
    mutate: (executor) =>
      outcomes(executor, (outcome) => {
        delete outcome.logs;
      }),
    fails: "executor.handlers.progress-and-logs",
  },
  {
    name: "answers a failure without its message",
    mutate: (executor) =>
      outcomes(executor, (outcome) => {
        if (outcome.op === "fail") {
          outcome.error = { name: "Error", message: "" };
        }
      }),
    fails: "executor.handlers.fail",
  },
  {
    name: "reports an unrecoverable failure as a retryable one",
    mutate: (executor) =>
      outcomes(executor, (outcome) => {
        if (outcome.status === "failed-fatal") {
          outcome.status = "failed";
        }
      }),
    fails: "executor.handlers.fatal",
  },
  {
    name: "names a timeout as an ordinary error",
    mutate: (executor) =>
      outcomes(executor, (outcome) => {
        if (outcome.error?.name === "JobTimeoutError") {
          outcome.error.name = "Error";
        }
      }),
    fails: "executor.time.timeout",
  },
  {
    name: "reports a running attempt as unknown",
    mutate: (executor) => async (request) => {
      const body = (await request
        .clone()
        .json()
        .catch(() => undefined)) as { op?: string } | undefined;
      const response = await executor(request);
      if (body?.op !== "status") {
        return response;
      }
      return await rewrite(response, (answer) => {
        for (const job of answer.jobs ?? []) {
          if (job.state === "running") {
            job.state = "unknown";
          }
        }
      });
    },
    fails: "executor.status.running",
  },
  {
    name: "answers that a running attempt is not running here",
    mutate: (executor) => async (request) => {
      const body = (await request
        .clone()
        .json()
        .catch(() => undefined)) as Record<string, any> | undefined;
      if (body?.op !== "cancel") {
        return await executor(request);
      }
      const text = JSON.stringify({
        v: 1,
        op: "cancel-result",
        id: body.id,
        jobs: body.jobs.map((job: { job: string }) => ({
          job: job.job,
          cancelled: false,
        })),
      });
      return new Response(text, {
        headers: {
          "content-type": "application/json",
          "bun-jobs-signature": await signEnvelope(text, {
            direction: "response",
            secret: SECRET,
          }),
        },
      });
    },
    fails: "executor.cancel.running",
  },
  {
    name: "buffers a stream until the job ends",
    mutate: (executor) => async (request) => {
      const response = await executor(request);
      if (
        !response.headers.get("content-type")?.startsWith("text/event-stream")
      ) {
        return response;
      }
      const text = await response.text();
      return new Response(text, {
        status: response.status,
        headers: response.headers,
      });
    },
    fails: "http-stream.stream.live",
  },
];

describe("conformRemoteExecutor's tiers: each mutant fails its check", () => {
  for (const mutant of HANDLER_MUTANTS) {
    it(
      mutant.name,
      async () => {
        const report = await conform(mutant.mutate(reference()), {
          skip: HANDLER_MUTANTS.map((other) => other.fails).filter(
            (id) => id !== mutant.fails,
          ),
        });
        const check = report.checks.find((entry) => entry.id === mutant.fails);
        expect(check?.status, report.toMarkdown()).toBe("fail");
        expect(report.ok).toBe(false);
      },
      30_000,
    );
  }

  for (const [mutant, fails] of [
    ["exit-on-sigterm", "executor.process.drain-sigterm"],
    ["sign-with-last-key", "executor.signing.rotation"],
    ["ignore-max-concurrency", "executor.invoke.capacity"],
  ] as const) {
    it(`process: ${mutant} fails ${fails}`, async () => {
      const spawn = (env: Record<string, string> = {}) =>
        spawnContract({ ...env, CONTRACT_MUTANT: mutant });
      const executor = await spawn();
      try {
        const report = await conformRemoteExecutor({
          url: executor.url,
          secret: SECRET,
          echoName: "echo",
          handlers: CONTRACT_NAMES,
          process: { executor, spawn },
          skip: [
            ...(fails === "executor.invoke.capacity"
              ? []
              : ["executor.invoke.capacity"]),
            "http-stream.process.frozen",
            "executor.time.timeout",
            "executor.status.running",
            "executor.cancel.running",
            "http-stream.stream.live",
          ],
        });
        const check = report.checks.find((entry) => entry.id === fails);
        expect(check?.status, report.toMarkdown()).toBe("fail");
      } finally {
        await executor.kill();
      }
    }, 60_000);
  }

  /** Runs `e2e.http` alone (with what it needs) against `fetch`, and returns that check. */
  async function e2eHttp(fetch: (request: Request) => Promise<Response>) {
    const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch });
    try {
      const report = await conformRemoteExecutor({
        url: `http://127.0.0.1:${server.port}/jobs`,
        secret: SECRET,
        echoName: "echo",
        handlers: CONTRACT_NAMES,
        e2e: true,
        skip: [
          ...HANDLER_MUTANTS.map((other) => other.fails),
          "e2e.http-stream",
        ],
      });
      return {
        report,
        check: report.checks.find((entry) => entry.id === "e2e.http"),
      };
    } finally {
      await server.stop(true);
    }
  }

  it("e2e: a result whose members come back in another order passes e2e.http", async () => {
    const { report, check } = await e2eHttp(
      outcomes(reference(), (outcome) => {
        if (outcome.result !== null && typeof outcome.result === "object") {
          outcome.result = Object.fromEntries(
            Object.entries(outcome.result).reverse(),
          );
        }
      }),
    );
    expect(check?.status, report.toMarkdown()).toBe("pass");
  }, 60_000);

  it("e2e: an echo with a value changed fails e2e.http", async () => {
    const { report, check } = await e2eHttp(
      outcomes(reference(), (outcome) => {
        // The end-to-end echo's data alone, so the checks before it still pass.
        if (outcome.result?.text?.startsWith?.("end to end") === true) {
          outcome.result.text = "changed";
        }
      }),
    );
    expect(check?.status, report.toMarkdown()).toBe("fail");
    expect(check?.detail).toContain("not its data");
  }, 60_000);

  it("e2e: an unrecoverable failure reported as retryable fails e2e.http", async () => {
    const mutant = outcomes(reference(), (outcome) => {
      if (outcome.status === "failed-fatal") {
        outcome.status = "failed";
        outcome.error = { name: "Error", message: outcome.error.message };
      }
    });
    const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: mutant });
    try {
      const report = await conformRemoteExecutor({
        url: `http://127.0.0.1:${server.port}/jobs`,
        secret: SECRET,
        echoName: "echo",
        handlers: CONTRACT_NAMES,
        e2e: true,
        skip: [
          ...HANDLER_MUTANTS.map((other) => other.fails),
          "e2e.http-stream",
        ],
      });
      const check = report.checks.find((entry) => entry.id === "e2e.http");
      expect(check?.status, report.toMarkdown()).toBe("fail");
      expect(check?.detail).toContain("not once");
    } finally {
      await server.stop(true);
    }
  }, 60_000);
});
