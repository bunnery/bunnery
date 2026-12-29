/**
 * `conformRemoteExecutor`: the reference executor passes every check, in
 * process and over a socket; each rule the kit claims to hold is shown by a
 * mutant, an executor broken in exactly that way, failing exactly the
 * check that names it (the negative controls).
 */
import type { RemoteExecutor } from "../../../lib/remote";
import type { RemoteConformanceReport } from "../../../lib/remote/testing/report";
import { describe, expect, it } from "bun:test";
import { assertConformance } from "../../../lib/provider/testing/report";
import { createRemoteExecutor, signEnvelope } from "../../../lib/remote";
import { serveHttp } from "../../../lib/remote/serve/index";
import { conformRemoteExecutor } from "../../../lib/remote/testing/conform";
import { contractHandlers } from "../../helpers/contractHandlers";
import { SECRET } from "../../helpers/remoteExecutor";

const URL_IN_PROCESS = "http://executor.test/jobs";

/** A reference executor with the executors' contract handlers. */
function reference(options: { maxBatch?: number } = {}): RemoteExecutor {
  return createRemoteExecutor({
    secret: SECRET,
    name: "reference",
    maxBatch: options.maxBatch ?? 4,
    handlers: contractHandlers(),
  });
}

/** Whether `check` is a tier's check skipped for want of its option. */
function tierSkipped(check: { status: string; detail?: string }): boolean {
  return (
    check.status === "skip" &&
    /^needs the `(?:handlers\.[a-z]+|process|e2e)`/.test(check.detail ?? "")
  );
}

/**
 * The ids of the checks that did not pass, with their status, leaving out
 * the tiers' checks skipped for want of their options.
 */
function notPassed(report: RemoteConformanceReport): Record<string, string> {
  return Object.fromEntries(
    report.checks
      .filter((check) => check.status !== "pass" && !tierSkipped(check))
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

/** A JSON value with every object's members in reverse order: the same value, another key order. */
function reordered(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(reordered);
  }
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .reverse()
        .map(([key, member]) => [key, reordered(member)]),
    );
  }
  return value;
}

/** Runs the kit in process against `handler`. */
function conform(
  handler: (request: Request) => Promise<Response>,
  extra: Partial<Parameters<typeof conformRemoteExecutor>[0]> = {},
) {
  return conformRemoteExecutor({
    url: URL_IN_PROCESS,
    secret: SECRET,
    echoName: "echo",
    fetch: handler,
    ...extra,
  });
}

describe("conformRemoteExecutor compares results as JSON values", () => {
  it("results whose members come back in another order pass every check", async () => {
    const executor = reference();
    const report = await conform(async (request) => {
      const response = await executor(request);
      // Signed JSON answers alone: a refusal and a stream are left as they are.
      if (
        request.method !== "POST" ||
        !response.headers.get("content-type")?.startsWith("application/json")
      ) {
        return response;
      }
      return await rewrite(response, (answer) => {
        if (Array.isArray(answer.outcomes)) {
          answer.outcomes = answer.outcomes.map(reordered);
        }
      });
    });
    expect(notPassed(report), report.toMarkdown()).toEqual({});
  });
});

describe("conformRemoteExecutor on the reference executor", () => {
  it("in process: every check passes", async () => {
    const report = await conform(reference());
    expect(notPassed(report)).toEqual({});
    expect(report.ok).toBe(true);
    expect(report.subject).toBe("reference");
    expect(report.protocol).toEqual({ declared: [1], host: 1 });
    expect(report.checks.length).toBeGreaterThanOrEqual(41);
    assertConformance(report);
  });

  it("over a real socket, served by serveHttp: every check passes", async () => {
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
      });
      expect(notPassed(report)).toEqual({});
    } finally {
      await server.server.stop(true);
    }
  });

  it("with maxBatch 1, the batch-of-two check is skipped, not failed", async () => {
    const report = await conform(reference({ maxBatch: 1 }));
    expect(notPassed(report)).toEqual({
      "executor.batching.keyed-outcomes": "skip",
    });
  });

  it("ids are stable and unique, and the report renders as a checklist", async () => {
    const report = await conform(reference());
    const ids = report.checks.map((check) => check.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) {
      expect(id).toMatch(
        /^(executor|http-stream)\.[a-z-]+\.[a-z-]+$|^e2e\.[a-z-]+$/,
      );
    }
    const markdown = report.toMarkdown();
    expect(markdown).toStartWith("# Conformance: reference\n");
    expect(markdown).toContain("- [x] `executor.handshake.full` (must)");
    expect(markdown).toContain("Result: conforms");
  });

  it("skip: a check the caller skips is reported skipped, and so are the ones after it", async () => {
    const report = await conform(reference(), {
      skip: ["http-stream.stream.answers"],
    });
    const skipped = notPassed(report);
    expect(skipped["http-stream.stream.answers"]).toBe("skip");
    expect(skipped["http-stream.stream.frames"]).toBe("skip");
    expect(report.ok).toBe(true);
  });

  it("an executor that never answers fails the report within its timeouts, rather than hanging", async () => {
    const started = Date.now();
    const report = await conform(() => new Promise<Response>(() => {}), {
      timeoutMs: 150,
    });
    expect(report.ok).toBe(false);
    expect(Date.now() - started).toBeLessThan(5_000);
    const full = report.checks.find(
      (check) => check.id === "executor.handshake.full",
    );
    expect(full).toMatchObject({
      status: "fail",
      detail: expect.stringContaining("150 ms"),
    });
  });

  it("refuses a scheme it has no checks for, and an empty echo name", async () => {
    await expect(
      conformRemoteExecutor({
        url: "udp://127.0.0.1:9",
        secret: SECRET,
        echoName: "echo",
      }),
    ).rejects.toMatchObject({
      name: "ConfigError",
      message: expect.stringContaining("no checks for udp:"),
    });
    await expect(
      conformRemoteExecutor({
        url: URL_IN_PROCESS,
        secret: SECRET,
        echoName: "",
      }),
    ).rejects.toMatchObject({ name: "ConfigError" });
  });
});

/** Each mutant: how it breaks the reference executor, and the checks that must then fail. */
const MUTANTS: {
  name: string;
  mutate: (executor: RemoteExecutor) => (request: Request) => Promise<Response>;
  fails: string[];
}[] = [
  {
    name: "changes a value in the echoed result",
    mutate: (executor) => async (request) => {
      const response = await executor(request);
      if (request.method !== "POST") {
        return response;
      }
      return await rewrite(response, (answer) => {
        for (const outcome of answer.outcomes ?? []) {
          if (outcome.result?.emoji !== undefined) {
            outcome.result.emoji = "x";
          }
        }
      });
    },
    fails: ["executor.invoke.completed"],
  },
  {
    name: "drops a member of the echoed result",
    mutate: (executor) => async (request) => {
      const response = await executor(request);
      if (request.method !== "POST") {
        return response;
      }
      return await rewrite(response, (answer) => {
        for (const outcome of answer.outcomes ?? []) {
          if (outcome.result?.emoji !== undefined) {
            delete outcome.result.emoji;
          }
        }
      });
    },
    fails: ["executor.invoke.completed"],
  },
  {
    name: "answers invokes unsigned",
    mutate: (executor) => async (request) => {
      const response = await executor(request);
      if (request.method !== "POST") {
        return response;
      }
      const headers = new Headers(response.headers);
      headers.delete("bun-jobs-signature");
      return new Response(response.body, { status: response.status, headers });
    },
    fails: ["executor.signing.accepted"],
  },
  {
    name: "answers the handshake unsigned",
    mutate: (executor) => async (request) => {
      const response = await executor(request);
      if (request.method !== "GET") {
        return response;
      }
      const headers = new Headers(response.headers);
      headers.delete("bun-jobs-signature");
      return new Response(response.body, { status: response.status, headers });
    },
    fails: ["executor.handshake.full"],
  },
  {
    name: "accepts a request signed with any key",
    mutate: (executor) => async (request) => {
      const response = await executor(request.clone() as Request);
      if (response.status === 401) {
        const code = ((await response.clone().json()) as { code: string }).code;
        if (code === "SIGNATURE_INVALID") {
          return new Response('{"op":"invoke-result"}', { status: 200 });
        }
      }
      return response;
    },
    fails: [
      "executor.signing.wrong-key",
      "executor.signing.wrong-direction",
      "executor.signing.body-changed",
    ],
  },
  {
    name: "answers an unknown op with a 500",
    mutate: (executor) => async (request) => {
      const response = await executor(request);
      if (response.status === 400) {
        const code = ((await response.clone().json()) as { code: string }).code;
        if (code === "UNSUPPORTED_OP") {
          return new Response("boom", { status: 500 });
        }
      }
      return response;
    },
    fails: [
      "executor.versioning.unknown-op",
      "executor.versioning.response-op",
    ],
  },
  {
    name: "re-encodes the result",
    mutate: (executor) => async (request) => {
      const response = await executor(request);
      if (request.method !== "POST" || response.status !== 200) {
        return response;
      }
      if (!response.headers.get("content-type")?.includes("json")) {
        return response;
      }
      return await rewrite(response, (body) => {
        for (const outcome of body.outcomes ?? []) {
          if (outcome.result?.text !== undefined) {
            outcome.result.text = outcome.result.text.normalize("NFD");
          }
        }
      });
    },
    fails: ["executor.invoke.completed"],
  },
  {
    name: "reports an unknown name as an ordinary failure",
    mutate: (executor) => async (request) => {
      const response = await executor(request);
      if (request.method !== "POST" || response.status !== 200) {
        return response;
      }
      if (!response.headers.get("content-type")?.includes("json")) {
        return response;
      }
      return await rewrite(response, (body) => {
        for (const outcome of body.outcomes ?? []) {
          if (outcome.status === "handler-not-found") {
            outcome.status = "failed";
          }
        }
      });
    },
    fails: ["executor.invoke.handler-not-found"],
  },
  {
    name: "drops the jobs past the batch instead of rejecting them",
    mutate: (executor) => async (request) => {
      const response = await executor(request);
      if (request.method !== "POST" || response.status !== 200) {
        return response;
      }
      if (!response.headers.get("content-type")?.includes("json")) {
        return response;
      }
      return await rewrite(response, (body) => {
        if (Array.isArray(body.outcomes)) {
          body.outcomes = body.outcomes.filter(
            (outcome: { op: string }) => outcome.op !== "rejected",
          );
        }
      });
    },
    fails: ["executor.batching.max-batch"],
  },
  {
    name: "has no /healthz",
    mutate: (executor) => async (request) =>
      new URL(request.url).pathname.endsWith("/healthz")
        ? new Response("not found", { status: 404 })
        : await executor(request),
    fails: ["executor.probe.healthz"],
  },
  {
    name: "streams without the opening comment",
    mutate: (executor) => async (request) => {
      const response = await executor(request);
      if (
        !response.headers.get("content-type")?.startsWith("text/event-stream")
      ) {
        return response;
      }
      const text = (await response.text()).replace(/^: open\n\n/, "");
      return new Response(text, {
        status: response.status,
        headers: response.headers,
      });
    },
    fails: ["http-stream.stream.open-comment"],
  },
  {
    name: "streams a frame changed on the way",
    mutate: (executor) => async (request) => {
      const response = await executor(request);
      if (
        !response.headers.get("content-type")?.startsWith("text/event-stream")
      ) {
        return response;
      }
      const text = (await response.text()).replace(
        '"op":"accepted"',
        '"op":"accepted","x":1',
      );
      return new Response(text, {
        status: response.status,
        headers: response.headers,
      });
    },
    fails: ["http-stream.stream.frames"],
  },
];

/** A signed 200 answer with `body`, as a mutant that accepts what it should refuse sends. */
async function signedOk(body: Record<string, unknown>): Promise<Response> {
  const text = JSON.stringify(body);
  return new Response(text, {
    status: 200,
    headers: {
      "content-type": "application/json",
      "bun-jobs-signature": await signEnvelope(text, {
        direction: "response",
        secret: SECRET,
      }),
    },
  });
}

/** The request's JSON body, or `undefined` when it has none or it is not JSON. */
async function bodyOf(
  request: Request,
): Promise<Record<string, any> | undefined> {
  if (request.method !== "POST") {
    return undefined;
  }
  try {
    return (await request.clone().json()) as Record<string, any>;
  } catch {
    return undefined;
  }
}

MUTANTS.push(
  {
    name: "accepts a body naming protocol version 2",
    mutate: (executor) => async (request) => {
      const body = await bodyOf(request);
      return body?.v === 2
        ? await signedOk({ v: 1, op: "pong", id: body.id })
        : await executor(request);
    },
    fails: ["executor.versioning.body-version"],
  },
  {
    name: "accepts an invoke without jobs",
    mutate: (executor) => async (request) => {
      const body = await bodyOf(request);
      return body?.op === "invoke" && body.jobs === undefined
        ? await signedOk({
            v: 1,
            op: "invoke-result",
            id: body.id,
            outcomes: [],
          })
        : await executor(request);
    },
    fails: ["executor.shape.missing-member"],
  },
  {
    name: "accepts an invoke naming one job twice",
    mutate: (executor) => async (request) => {
      const body = await bodyOf(request);
      const ids = (body?.jobs ?? []).map((job: { id: string }) => job.id);
      return body?.op === "invoke" && new Set(ids).size < ids.length
        ? await signedOk({
            v: 1,
            op: "invoke-result",
            id: body.id,
            outcomes: [],
          })
        : await executor(request);
    },
    fails: ["executor.shape.duplicate-job"],
  },
  {
    name: "fences a claim made at the same instant by another worker",
    mutate: (executor) => async (request) => {
      const body = await bodyOf(request);
      const response = await executor(request);
      if (!String(body?.jobs?.[0]?.fence ?? "").startsWith("conf-b:")) {
        return response;
      }
      return await rewrite(response, (answer) => {
        answer.outcomes = answer.outcomes.map((outcome: { job: string }) => ({
          op: "rejected",
          job: outcome.job,
          code: "FENCED",
        }));
      });
    },
    fails: ["executor.fencing.unordered"],
  },
);

/** Mutants that break a `should`: the check warns, and the report still conforms. */
const SHOULD_MUTANTS: {
  name: string;
  mutate: (executor: RemoteExecutor) => (request: Request) => Promise<Response>;
  warns: string;
}[] = [
  {
    name: "answers HEAD with a 404",
    mutate: (executor) => async (request) =>
      request.method === "HEAD"
        ? new Response(null, { status: 404 })
        : await executor(request),
    warns: "executor.probe.head",
  },
  {
    name: "answers PUT with a plain 404",
    mutate: (executor) => async (request) =>
      request.method === "PUT"
        ? new Response("not found", { status: 404 })
        : await executor(request),
    warns: "executor.shape.method",
  },
  {
    name: "runs a canary whose data is malformed",
    mutate: (executor) => async (request) => {
      const body = await bodyOf(request);
      const job = body?.jobs?.[0];
      const response = await executor(request);
      if (
        job?.name !== "bun-jobs:canary" ||
        (typeof job.data?.nonce === "string" && job.data.steps === undefined)
      ) {
        return response;
      }
      if (typeof job.data?.nonce === "string" && job.data.steps <= 10) {
        return response;
      }
      return await rewrite(response, (answer) => {
        answer.outcomes = answer.outcomes.map(
          (outcome: Record<string, unknown>) => ({
            ...outcome,
            op: "result",
            status: "completed",
            result: { ok: true },
          }),
        );
      });
    },
    warns: "executor.health.canary-malformed",
  },
];

describe("conformRemoteExecutor's negative controls: a mutant breaking a should warns", () => {
  for (const mutant of SHOULD_MUTANTS) {
    it(mutant.name, async () => {
      const report = await conform(mutant.mutate(reference()));
      const check = report.checks.find((entry) => entry.id === mutant.warns);
      expect(check?.status, report.toMarkdown()).toBe("warn");
      expect(notPassed(report)).toEqual({ [mutant.warns]: "warn" });
    });
  }
});

describe("conformRemoteExecutor's negative controls: each mutant fails its check", () => {
  for (const mutant of MUTANTS) {
    it(mutant.name, async () => {
      const report = await conform(mutant.mutate(reference()));
      const failed = report.checks
        .filter((check) => check.status === "fail" || check.status === "warn")
        .map((check) => check.id);
      for (const id of mutant.fails) {
        expect(failed, `${id} in ${report.toMarkdown()}`).toContain(id);
      }
      expect(report.ok).toBe(false);
      expect(() => assertConformance(report)).toThrow(mutant.fails[0]);
    });
  }
});
