import type { JsonObject, JsonValue } from "@bunnery/contract";
import type { RemoteInvokeJob } from "../../types";
import { isJsonObject } from "../../json";
import type { ReadAnswer } from "../client";
import type {
  ConformanceBinding,
  ConformanceContext,
  ExecutorCheck,
} from "../run";
import { REMOTE_CANARY_JOB } from "../../executor/canary";
import { REMOTE_HEADERS, WORKER_PROTOCOL_VERSION } from "../../constants";
import { get, invokeEnvelope, invokeJob, post, read } from "../client";
import { expectThat, numbersIn } from "../run";

/**
 * The `http` binding's checks: the protocol's rules as an executor behind
 * plain HTTP must keep them (the handshake, signing, the order of the
 * refusals, invoke, batches, idempotency, fencing, status, cancel, ping,
 * health, the size limit and the probes). Every other binding over HTTP
 * builds on these: `http-stream` runs after them.
 */

/** A payload that round-trips JSON exactly only if nothing re-encodes it. */
const ECHO_DATA = Object.freeze({
  text: "conformance ✓ — ünïcödé \u2028 line\r\nbreak",
  emoji: "🧪",
  numbers: [0, -1, 1.5, 1e21, Number.MAX_SAFE_INTEGER],
  nested: { empty: {}, list: [], flag: true, nothing: null },
});

/** The problem `code` of an answer, when its body is a problem. */
function problemOf(answer: ReadAnswer): string | undefined {
  const code = bodyOf(answer).code;
  return typeof code === "string" ? code : undefined;
}

/** An answer's body when it is a JSON object, else an empty one. */
function bodyOf(answer: ReadAnswer): JsonObject {
  return isJsonObject(answer.body) ? answer.body : {};
}

/** The objects in a JSON list, for an answer's `outcomes` or `jobs`. */
function objectsIn(value: JsonValue | undefined): JsonObject[] {
  return Array.isArray(value) ? value.filter(isJsonObject) : [];
}

/** A short description of an answer, for a failed check's detail. */
function describe(answer: ReadAnswer): string {
  const code = problemOf(answer);
  return `HTTP ${answer.status}${code === undefined ? "" : ` ${code}`}${answer.text.length > 0 ? `: ${answer.text.slice(0, 200)}` : ""}`;
}

/** Sends a signed invoke of `jobs` and reads its unary answer. */
async function invoke(
  context: ConformanceContext,
  jobs: readonly RemoteInvokeJob[],
  options: {
    now?: number;
    budgetMs?: number;
    extra?: JsonObject;
  } = {},
): Promise<{ id: string; answer: ReadAnswer; outcomes: JsonObject[] }> {
  const envelope = invokeEnvelope(context.client, jobs, options);
  const answer = await read(
    context.client,
    await context.client.send(await post(context.client, envelope)),
  );
  const outcomes = objectsIn(bodyOf(answer).outcomes);
  return { id: envelope.id, answer, outcomes };
}

/** Fails unless `answer` is a signed `200` invoke-result answering `id`. */
function expectInvokeResult(answer: ReadAnswer, id: string): void {
  expectThat(
    answer.status === 200,
    () => `expected 200, got ${describe(answer)}`,
  );
  expectThat(
    answer.signed,
    "the answer's signature does not verify as a response under the secret",
  );
  const body = bodyOf(answer);
  expectThat(
    body.op === "invoke-result",
    () => `expected op "invoke-result", got ${JSON.stringify(body.op)}`,
  );
  expectThat(
    body.id === id,
    () =>
      `the answer's id ${JSON.stringify(body.id)} is not the request's ${id}`,
  );
}

/** Expects a `401` refusal with `code`, unsigned. */
function expectRefusal(answer: ReadAnswer, status: number, code: string): void {
  expectThat(
    answer.status === status && problemOf(answer) === code,
    () => `expected ${status} ${code}, got ${describe(answer)}`,
  );
  if (status === 401) {
    expectThat(
      !answer.hasSignature,
      "a 401 refusal carries a signature: a caller without the secret obtained one over bytes it chose",
    );
  }
}

/** A signed invoke of one echo job, as a request ready to send. */
async function echoRequest(
  context: ConformanceContext,
  options: Parameters<typeof post>[2] = {},
): Promise<Request> {
  const envelope = invokeEnvelope(context.client, [
    invokeJob(context.client, context.echoName, { ping: 1 }),
  ]);
  return await post(context.client, envelope, options);
}

/** Sends `request` and reads the answer. */
async function answerTo(
  context: ConformanceContext,
  request: Request,
): Promise<ReadAnswer> {
  return await read(context.client, await context.client.send(request));
}

/** Fails unless `answer` is a problem `status` `code`, typed, and signed exactly when `signed`. */
function expectProblem(
  answer: ReadAnswer,
  status: number,
  code: string,
  signed: boolean,
): JsonObject {
  const body = bodyOf(answer);
  expectThat(
    answer.status === status && body.code === code,
    () => `expected ${status} ${code}, got ${describe(answer)}`,
  );
  expectThat(
    (answer.headers.get("content-type") ?? "").includes(
      "application/problem+json",
    ),
    () =>
      `the ${code} answer's content-type is ${JSON.stringify(answer.headers.get("content-type"))}, not application/problem+json`,
  );
  expectThat(
    body.type === `urn:bun-jobs:error:${code}` && body.status === status,
    () =>
      `the ${code} problem's type and status are ${JSON.stringify(body.type)} and ${JSON.stringify(body.status)}`,
  );
  expectThat(
    signed ? answer.signed : !answer.hasSignature,
    signed
      ? `the ${code} answer to an authentic request is not signed`
      : `the ${code} answer carries a signature over bytes a caller chose`,
  );
  return body;
}

const HS = "executor.handshake.full";

/** The checks, in order. */
const checks: ExecutorCheck[] = [
  {
    id: "executor.handshake.public",
    level: "must",
    async run(context) {
      const answer = await answerTo(
        context,
        await get(context.client, { unsigned: true }),
      );
      expectThat(
        answer.status === 200,
        () => `an unsigned GET answered ${describe(answer)}`,
      );
      const body = bodyOf(answer);
      expectThat(
        body.op === "handshake",
        () => `expected op "handshake", got ${JSON.stringify(body.op)}`,
      );
      expectThat(
        Array.isArray(body.protocols) &&
          body.protocols.includes(WORKER_PROTOCOL_VERSION),
        () =>
          `protocols ${JSON.stringify(body.protocols)} does not list ${WORKER_PROTOCOL_VERSION}`,
      );
      expectThat(
        body.authenticated === null || body.authenticated === undefined,
        `an unsigned GET answered authenticated: ${String(body.authenticated)}`,
      );
      for (const field of [
        "names",
        "features",
        "secretHash",
        "maxBodyBytes",
      ] as const) {
        expectThat(
          body[field] === undefined,
          `the public handshake discloses "${field}"`,
        );
      }
      expectThat(
        typeof body.maxBatch === "number" &&
          typeof body.maxDurationMs === "number",
        "maxBatch or maxDurationMs is missing",
      );
      context.notes.protocols = numbersIn(body.protocols);
    },
  },
  {
    id: HS,
    level: "must",
    async run(context) {
      const answer = await answerTo(context, await get(context.client));
      expectThat(
        answer.status === 200,
        () => `a signed GET answered ${describe(answer)}`,
      );
      expectThat(
        answer.signed,
        "the full handshake's signature does not verify as a response",
      );
      const body = bodyOf(answer);
      expectThat(
        body.authenticated === true,
        `a signed GET answered authenticated: ${String(body.authenticated)}`,
      );
      expectThat(
        Array.isArray(body.protocols) &&
          body.protocols.includes(WORKER_PROTOCOL_VERSION),
        "protocols does not list 1",
      );
      expectThat(
        typeof body.maxBatch === "number" &&
          Number.isInteger(body.maxBatch) &&
          body.maxBatch >= 1,
        `maxBatch ${String(body.maxBatch)} is not a positive integer`,
      );
      expectThat(
        typeof body.maxDurationMs === "number" &&
          Number.isFinite(body.maxDurationMs) &&
          body.maxDurationMs > 0,
        `maxDurationMs ${String(body.maxDurationMs)} is not positive`,
      );
      expectThat(isJsonObject(body.features), "features is missing");
      expectThat(
        Array.isArray(body.names) &&
          (body.names.includes("*") || body.names.includes(context.echoName)),
        () =>
          `names ${JSON.stringify(body.names)} does not list the echo job "${context.echoName}"`,
      );
      const name = typeof body.name === "string" ? body.name : undefined;
      const maxBodyBytes =
        typeof body.maxBodyBytes === "number" ? body.maxBodyBytes : undefined;
      const features = Object.keys(body.features);
      context.handshake = {
        ...(name === undefined ? {} : { name }),
        maxBatch: body.maxBatch,
        ...(maxBodyBytes === undefined ? {} : { maxBodyBytes }),
        features,
      };
      context.notes.protocols = numbersIn(body.protocols);
      return `${name ?? "unnamed"}, maxBatch ${body.maxBatch}, maxDurationMs ${body.maxDurationMs}, features ${features.join(" ")}`;
    },
  },
  {
    id: "executor.handshake.wrong-key",
    level: "should",
    after: [HS],
    async run(context) {
      const answer = await answerTo(
        context,
        await get(context.client, {
          secret: "conformance-not-the-secret-0123456789",
        }),
      );
      const body = bodyOf(answer);
      expectThat(
        !answer.signed && !answer.hasSignature,
        "a GET signed with another key got a signed answer",
      );
      expectThat(
        body.names === undefined && body.secretHash === undefined,
        "a GET signed with another key got the full handshake",
      );
    },
  },
  {
    id: "executor.signing.accepted",
    level: "must",
    after: [HS],
    async run(context) {
      const request = await echoRequest(context);
      const id = request.headers.get(REMOTE_HEADERS.id)!;
      const answer = await answerTo(context, request);
      expectInvokeResult(answer, id);
      expectThat(
        answer.headers.get(REMOTE_HEADERS.id) === id,
        "the answer's bun-jobs-id header is not the request's",
      );
    },
  },
  {
    id: "executor.signing.no-store",
    level: "should",
    after: ["executor.signing.accepted"],
    async run(context) {
      const answer = await answerTo(context, await echoRequest(context));
      const value = answer.headers.get("cache-control") ?? "";
      expectThat(
        value.includes("no-store"),
        `cache-control is ${JSON.stringify(value)}, not no-store`,
      );
    },
  },
  ...(
    [
      ["missing", { unsigned: true }, "SIGNATURE_MISSING"],
      ["malformed", { signature: "t=abc,v1=nothex" }, "SIGNATURE_MISSING"],
      [
        "wrong-key",
        { secret: "conformance-not-the-secret-0123456789" },
        "SIGNATURE_INVALID",
      ],
      ["wrong-direction", { direction: "response" }, "SIGNATURE_INVALID"],
      [
        "body-changed",
        { signedBody: '{"op":"invoke","changed":true}' },
        "SIGNATURE_INVALID",
      ],
      ["timestamp-past", { now: Date.now() - 400_000 }, "SIGNATURE_TIMESTAMP"],
      [
        "timestamp-future",
        { now: Date.now() + 400_000 },
        "SIGNATURE_TIMESTAMP",
      ],
    ] as const
  ).map(([name, options, code]): ExecutorCheck => ({
    id: `executor.signing.${name}`,
    level: "must",
    after: [HS],
    async run(context) {
      // The clock is read when the check runs, not when the list was built.
      const fresh =
        name === "timestamp-past"
          ? { now: Date.now() - 400_000 }
          : name === "timestamp-future"
            ? { now: Date.now() + 400_000 }
            : options;
      expectRefusal(
        await answerTo(context, await echoRequest(context, fresh)),
        401,
        code,
      );
    },
  })),
  {
    id: "executor.signing.replayed",
    level: "should",
    after: ["executor.signing.accepted"],
    feature: "replay-protection",
    async run(context) {
      const request = await echoRequest(context);
      // Two requests of the same bytes and headers: the second is the replay.
      const bytes = await request.arrayBuffer();
      const again = () =>
        new Request(request.url, {
          method: request.method,
          headers: request.headers,
          body: bytes,
        });
      const copy = again();
      const first = await answerTo(context, again());
      expectThat(
        first.status === 200,
        () => `the first copy answered ${describe(first)}`,
      );
      expectRefusal(await answerTo(context, copy), 401, "REPLAYED");
    },
  },
  {
    id: "executor.versioning.unsupported-protocol",
    level: "must",
    after: [HS],
    async run(context) {
      const answer = await answerTo(
        context,
        await echoRequest(context, {
          headers: { [REMOTE_HEADERS.protocol]: "999" },
        }),
      );
      expectThat(
        answer.status === 400 && problemOf(answer) === "UNSUPPORTED_PROTOCOL",
        () => `expected 400 UNSUPPORTED_PROTOCOL, got ${describe(answer)}`,
      );
      const supported = bodyOf(answer).supported;
      expectThat(
        Array.isArray(supported) && supported.includes(WORKER_PROTOCOL_VERSION),
        () =>
          `supported is ${JSON.stringify(supported)}, not a list with ${WORKER_PROTOCOL_VERSION}`,
      );
    },
  },
  {
    id: "executor.versioning.unknown-op",
    level: "must",
    after: [HS],
    async run(context) {
      const envelope = {
        v: 1,
        op: "x-conformance-op",
        id: context.client.id("op"),
      };
      const answer = await answerTo(
        context,
        await post(context.client, envelope),
      );
      expectThat(
        answer.status === 400 && problemOf(answer) === "UNSUPPORTED_OP",
        () => `expected 400 UNSUPPORTED_OP, got ${describe(answer)}`,
      );
    },
  },
  {
    id: "executor.versioning.response-op",
    level: "must",
    after: [HS],
    async run(context) {
      const envelope = { v: 1, op: "pong", id: context.client.id("op") };
      const answer = await answerTo(
        context,
        await post(context.client, envelope),
      );
      expectThat(
        answer.status === 400 && problemOf(answer) === "UNSUPPORTED_OP",
        () =>
          `a response's op sent as a request: expected 400 UNSUPPORTED_OP, got ${describe(answer)}`,
      );
    },
  },
  {
    id: "executor.versioning.not-json",
    level: "must",
    after: [HS],
    async run(context) {
      // Unique bytes: the same body signed twice in one second is a replay.
      const answer = await answerTo(
        context,
        await post(context.client, `{not json ${context.client.id("nj")}`),
      );
      expectThat(
        answer.status === 400 && problemOf(answer) === "VALIDATION",
        () => `expected 400 VALIDATION, got ${describe(answer)}`,
      );
      expectThat(
        answer.signed,
        "a refusal of an authentic request is not signed",
      );
    },
  },
  {
    id: "executor.probe.head",
    level: "should",
    async run(context) {
      const response = await context.client.send(
        new Request(context.client.url, { method: "HEAD" }),
      );
      const text = await response.text();
      expectThat(
        response.status === 200 && text.length === 0,
        () =>
          `HEAD answered HTTP ${response.status} with ${text.length} bytes of body, not 200 and none`,
      );
    },
  },
  {
    id: "executor.versioning.body-version",
    level: "must",
    after: [HS],
    async run(context) {
      const answer = await answerTo(
        context,
        await post(context.client, {
          v: 2,
          op: "ping",
          id: context.client.id("p"),
        }),
      );
      const body = expectProblem(answer, 400, "UNSUPPORTED_PROTOCOL", true);
      expectThat(
        Array.isArray(body.supported) &&
          body.supported.includes(WORKER_PROTOCOL_VERSION),
        () =>
          `the refusal's supported is ${JSON.stringify(body.supported)}, not a list holding ${WORKER_PROTOCOL_VERSION}`,
      );
    },
  },
  {
    id: "executor.shape.missing-member",
    level: "must",
    after: [HS],
    async run(context) {
      const { jobs: _jobs, ...noJobs } = invokeEnvelope(context.client, [
        invokeJob(context.client, context.echoName, null),
      ]);
      const cases: [string, Partial<ReturnType<typeof invokeEnvelope>>][] = [
        ["an invoke without jobs", noJobs],
        [
          "a job with attempt 0",
          invokeEnvelope(context.client, [
            invokeJob(context.client, context.echoName, null, { attempt: 0 }),
          ]),
        ],
        [
          "a fence without a colon",
          invokeEnvelope(context.client, [
            invokeJob(context.client, context.echoName, null, {
              fence: "no colon",
            }),
          ]),
        ],
      ];
      for (const [what, envelope] of cases) {
        const answer = await answerTo(
          context,
          await post(context.client, envelope),
        );
        expectThat(
          answer.status === 400 && problemOf(answer) === "VALIDATION",
          () => `${what} answered ${describe(answer)}, not 400 VALIDATION`,
        );
      }
    },
  },
  {
    id: "executor.shape.duplicate-job",
    level: "must",
    after: [HS],
    async run(context) {
      const job = invokeJob(context.client, context.echoName, null);
      const answer = await answerTo(
        context,
        await post(
          context.client,
          invokeEnvelope(context.client, [job, { ...job }]),
        ),
      );
      expectProblem(answer, 400, "VALIDATION", true);
    },
  },
  {
    id: "executor.shape.method",
    level: "should",
    async run(context) {
      const answer = await answerTo(
        context,
        new Request(context.client.url, { method: "PUT", body: "{}" }),
      );
      expectProblem(answer, 405, "UNSUPPORTED_OP", false);
      expectThat(
        (answer.headers.get("allow") ?? "").includes("POST"),
        () =>
          `the 405's Allow is ${JSON.stringify(answer.headers.get("allow"))}, without POST`,
      );
    },
  },
  {
    id: "executor.invoke.completed",
    level: "must",
    after: ["executor.signing.accepted"],
    async run(context) {
      const job = invokeJob(context.client, context.echoName, ECHO_DATA);
      const { id, answer, outcomes } = await invoke(context, [job]);
      expectInvokeResult(answer, id);
      expectThat(
        outcomes.length === 1,
        () => `expected one outcome, got ${outcomes.length}`,
      );
      const [outcome] = outcomes;
      expectThat(
        outcome.op === "result" && outcome.status === "completed",
        () => `the echo job answered ${JSON.stringify(outcome)}`,
      );
      expectThat(
        outcome.job === job.id && outcome.attempt === job.attempt,
        "the outcome is not keyed by the job's id and attempt",
      );
      expectThat(
        outcome.fence === job.fence,
        "the outcome does not carry the attempt's fence",
      );
      expectThat(
        // The same JSON value: an object's members may come back in any order.
        Bun.deepEquals(outcome.result, ECHO_DATA, true),
        () =>
          `the result did not round-trip: ${JSON.stringify(outcome.result)}`,
      );
    },
  },
  {
    id: "executor.invoke.raw-bytes",
    level: "must",
    after: ["executor.invoke.completed"],
    async run(context) {
      // Bytes that parse to the same value but are not what JSON.stringify
      // writes: an executor (or anything in front of it) that parses the
      // body and serialises it again checks the signature over other bytes.
      const job = invokeJob(context.client, context.echoName, { text: "é ✓" });
      const envelope = invokeEnvelope(context.client, [job]);
      const id = envelope.id;
      const text = JSON.stringify(envelope, null, 1)
        .replaceAll("é", String.raw`\u00e9`)
        .replaceAll("✓", String.raw`\u2713`);
      const answer = await answerTo(
        context,
        await post(context.client, text, { id }),
      );
      expectThat(
        answer.status === 200,
        () =>
          `a body in another valid JSON spelling answered ${describe(answer)}: is the signature checked over a re-serialised body, not the bytes as sent?`,
      );
      expectInvokeResult(answer, id);
      const outcome = objectsIn(bodyOf(answer).outcomes)[0];
      expectThat(
        outcome?.op === "result" &&
          Bun.deepEquals(outcome.result, { text: "é ✓" }, true),
        () => `the escaped data answered ${JSON.stringify(outcome)}`,
      );
    },
  },
  {
    id: "executor.invoke.unknown-members",
    level: "must",
    after: ["executor.invoke.completed"],
    async run(context) {
      const job = {
        ...invokeJob(context.client, context.echoName, { ok: true }),
        "x-conformance": { future: 1 },
      };
      const { id, answer, outcomes } = await invoke(context, [job], {
        extra: { "x-conformance": "a member from a newer worker" },
      });
      expectInvokeResult(answer, id);
      expectThat(
        outcomes[0]?.op === "result",
        () =>
          `with unknown members the job answered ${JSON.stringify(outcomes[0])}`,
      );
    },
  },
  {
    id: "executor.invoke.handler-not-found",
    level: "must",
    after: ["executor.signing.accepted"],
    async run(context) {
      const job = invokeJob(context.client, context.unknownName, null);
      const { id, answer, outcomes } = await invoke(context, [job]);
      expectInvokeResult(answer, id);
      const outcome = outcomes[0];
      expectThat(
        outcome?.op === "fail" && outcome.status === "handler-not-found",
        () =>
          `an unknown name answered ${JSON.stringify(outcome)}, not a fail with status "handler-not-found"`,
      );
      const error = outcome.error;
      expectThat(
        isJsonObject(error) &&
          typeof error.name === "string" &&
          typeof error.message === "string",
        "the error is not { name, message }",
      );
    },
  },
  {
    id: "executor.invoke.worker-clock",
    level: "must",
    after: ["executor.invoke.completed"],
    async run(context) {
      // The worker's clock an hour behind the executor's: the time left is
      // `deadlineAt - now`, read from the worker's clock alone.
      const job = invokeJob(context.client, context.echoName, {
        clock: "skewed",
      });
      const { id, answer, outcomes } = await invoke(context, [job], {
        now: Date.now() - 3_600_000,
      });
      expectInvokeResult(answer, id);
      expectThat(
        outcomes[0]?.op === "result",
        () =>
          `with the worker's clock an hour behind, the job answered ${JSON.stringify(outcomes[0])}: did the executor compare deadlineAt with its own clock?`,
      );
    },
  },
  {
    id: "executor.batching.keyed-outcomes",
    level: "must",
    after: ["executor.invoke.completed", "executor.invoke.handler-not-found"],
    async run(context) {
      if ((context.handshake?.maxBatch ?? 1) < 2) {
        return { skip: "maxBatch is 1" };
      }
      const jobs = [
        invokeJob(context.client, context.unknownName, null),
        invokeJob(context.client, context.echoName, { n: 1 }),
      ];
      const { id, answer, outcomes } = await invoke(context, jobs);
      expectInvokeResult(answer, id);
      expectThat(
        outcomes.length === 2,
        () => `two jobs, ${outcomes.length} outcomes`,
      );
      const byId = new Map(outcomes.map((outcome) => [outcome.job, outcome]));
      expectThat(
        byId.get(jobs[1].id)?.op === "result",
        "the echo job failed beside a failing one: one job's failure failed the batch",
      );
      expectThat(
        byId.get(jobs[0].id)?.op === "fail",
        "the unknown job did not fail",
      );
      expectThat(
        outcomes.every((outcome) => jobs.some((job) => job.id === outcome.job)),
        "an outcome names a job that was not sent",
      );
    },
  },
  {
    id: "executor.batching.max-batch",
    level: "must",
    after: ["executor.invoke.completed"],
    async run(context) {
      const max = context.handshake?.maxBatch ?? 1;
      if (max > 64) {
        return { skip: `maxBatch is ${max}, above what the kit sends` };
      }
      const jobs = Array.from({ length: max + 1 }, (_, n) =>
        invokeJob(context.client, context.echoName, { n }),
      );
      const { id, answer, outcomes } = await invoke(context, jobs);
      expectInvokeResult(answer, id);
      expectThat(
        outcomes.length === jobs.length,
        () =>
          `${jobs.length} jobs, ${outcomes.length} outcomes: every job gets exactly one`,
      );
      const rejected = outcomes.filter((outcome) => outcome.op === "rejected");
      expectThat(
        rejected.length >= 1 &&
          rejected.every((outcome) => outcome.code === "BUSY"),
        () =>
          `one past maxBatch ${max}: expected a rejected BUSY, got ${JSON.stringify(outcomes.map((outcome) => outcome.op))}`,
      );
      const ran = outcomes.filter((outcome) => outcome.op === "result").length;
      expectThat(
        ran <= max,
        () => `${ran} jobs ran, more than maxBatch ${max}`,
      );
    },
  },
  {
    id: "executor.idempotency.redelivery",
    level: "should",
    after: ["executor.invoke.completed"],
    feature: "idempotency",
    async run(context) {
      const job = invokeJob(context.client, context.echoName, {
        once: context.client.id("k"),
      });
      const first = await invoke(context, [job]);
      expectInvokeResult(first.answer, first.id);
      const again = await invoke(context, [{ ...job, delivery: 2 }]);
      expectInvokeResult(again.answer, again.id);
      const [recorded] = first.outcomes;
      const [repeated] = again.outcomes;
      expectThat(
        Bun.deepEquals(repeated, recorded, true) ||
          (repeated?.op === "result" &&
            recorded?.op === "result" &&
            Bun.deepEquals(repeated.result, recorded.result, true)),
        () =>
          `a redelivery answered ${JSON.stringify(again.outcomes[0])}, not the recorded ${JSON.stringify(first.outcomes[0])}`,
      );
    },
  },
  {
    id: "executor.fencing.stale",
    level: "should",
    after: ["executor.invoke.completed"],
    feature: "fencing",
    async run(context) {
      const id = context.client.id("job");
      const newer = invokeJob(context.client, context.echoName, null, {
        id,
        attempt: 2,
        fence: "conf-newer:2000",
      });
      const older = invokeJob(context.client, context.echoName, null, {
        id,
        attempt: 1,
        fence: "conf-older:1000",
      });
      const first = await invoke(context, [newer]);
      expectInvokeResult(first.answer, first.id);
      const stale = await invoke(context, [older]);
      expectInvokeResult(stale.answer, stale.id);
      const outcome = stale.outcomes[0];
      expectThat(
        outcome?.op === "rejected" && outcome.code === "STALE_FENCE",
        () =>
          `an older fence after a newer one answered ${JSON.stringify(outcome)}, not rejected STALE_FENCE`,
      );
    },
  },
  {
    id: "executor.fencing.unordered",
    level: "must",
    after: ["executor.invoke.completed"],
    feature: "fencing",
    async run(context) {
      const id = context.client.id("job");
      const first = await invoke(context, [
        invokeJob(context.client, context.echoName, null, {
          id,
          attempt: 1,
          fence: "conf-a:5000",
        }),
      ]);
      const second = await invoke(context, [
        invokeJob(context.client, context.echoName, null, {
          id,
          attempt: 2,
          fence: "conf-b:5000",
        }),
      ]);
      expectThat(
        first.outcomes[0]?.op === "result" &&
          second.outcomes[0]?.op === "result",
        () =>
          `two claims at one instant (same fence time, other tokens) answered ${JSON.stringify(first.outcomes[0])} and ${JSON.stringify(second.outcomes[0])}: neither is older, so both run`,
      );
    },
  },
  {
    id: "executor.status.done-and-unknown",
    level: "should",
    after: ["executor.invoke.completed"],
    feature: "attempt-status",
    async run(context) {
      const job = invokeJob(context.client, context.echoName, { status: true });
      const ran = await invoke(context, [job]);
      expectInvokeResult(ran.answer, ran.id);
      const queue = { ns: "conformance", queue: "conformance" };
      const unknown = context.client.id("job");
      const envelope = {
        v: 1,
        op: "status",
        id: context.client.id("st"),
        jobs: [
          { queue, job: job.id, attempt: 1 },
          { queue, job: unknown, attempt: 1 },
        ],
      };
      const answer = await answerTo(
        context,
        await post(context.client, envelope),
      );
      expectThat(
        answer.status === 200 && answer.signed,
        () => `status answered ${describe(answer)}`,
      );
      const states = objectsIn(bodyOf(answer).jobs);
      const of = (id: string) =>
        states.find((entry) => entry.job === id)?.state;
      expectThat(
        of(job.id) === "done",
        () => `a finished attempt's state is ${String(of(job.id))}, not "done"`,
      );
      expectThat(
        of(unknown) === "unknown",
        () => `an attempt never sent is ${String(of(unknown))}, not "unknown"`,
      );
    },
  },
  {
    id: "executor.cancel.answers",
    level: "should",
    after: ["executor.signing.accepted"],
    feature: "cancel",
    async run(context) {
      const envelope = {
        v: 1,
        op: "cancel",
        id: context.client.id("cx"),
        reason: "cancelled",
        jobs: [
          {
            queue: { ns: "conformance", queue: "conformance" },
            job: context.client.id("job"),
            attempt: 1,
          },
        ],
      };
      const answer = await answerTo(
        context,
        await post(context.client, envelope),
      );
      expectThat(
        answer.status === 200 && answer.signed,
        () => `cancel answered ${describe(answer)}`,
      );
      const body = bodyOf(answer);
      expectThat(
        body.op === "cancel-result",
        `expected op "cancel-result", got ${JSON.stringify(body.op)}`,
      );
      expectThat(
        objectsIn(body.jobs)[0]?.cancelled === false,
        "a cancel of an attempt not running here did not answer cancelled: false",
      );
    },
  },
  {
    id: "executor.health.ping",
    level: "must",
    after: ["executor.signing.accepted"],
    async run(context) {
      const envelope = { v: 1, op: "ping", id: context.client.id("pg") };
      const answer = await answerTo(
        context,
        await post(context.client, envelope),
      );
      expectThat(
        answer.status === 200 && answer.signed,
        () => `ping answered ${describe(answer)}`,
      );
      expectThat(
        bodyOf(answer).op === "pong",
        "ping was not answered with pong",
      );
    },
  },
  {
    id: "executor.health.checks",
    level: "should",
    after: ["executor.signing.accepted"],
    feature: "health",
    async run(context) {
      const envelope = { v: 1, op: "health", id: context.client.id("hl") };
      const answer = await answerTo(
        context,
        await post(context.client, envelope),
      );
      expectThat(
        answer.status === 200 && answer.signed,
        () => `health answered ${describe(answer)}`,
      );
      const body = bodyOf(answer);
      expectThat(
        body.op === "health-result" && typeof body.ok === "boolean",
        "health was not answered with health-result and ok",
      );
      expectThat(
        body.checks === undefined || Array.isArray(body.checks),
        "checks is not a list",
      );
    },
  },
  {
    id: "executor.health.canary",
    level: "should",
    after: ["executor.invoke.completed"],
    feature: "canary",
    async run(context) {
      const job = invokeJob(context.client, REMOTE_CANARY_JOB, {
        nonce: context.client.id("n"),
      });
      const { id, answer, outcomes } = await invoke(context, [job]);
      expectInvokeResult(answer, id);
      expectThat(
        outcomes[0]?.op === "result",
        () => `the canary answered ${JSON.stringify(outcomes[0])}`,
      );
    },
  },
  {
    id: "executor.health.canary-malformed",
    level: "should",
    after: ["executor.health.canary"],
    feature: "canary",
    async run(context) {
      const malformed: JsonValue[] = [
        { nonce: 5 },
        { nonce: "n", steps: 11 },
        null,
      ];
      for (const data of malformed) {
        const { outcomes } = await invoke(context, [
          invokeJob(context.client, REMOTE_CANARY_JOB, data),
        ]);
        const [outcome] = outcomes;
        expectThat(
          outcome?.op === "fail" && outcome.status === "failed-fatal",
          () =>
            `a canary with data ${JSON.stringify(data)} answered ${JSON.stringify(outcome)}, not a failed-fatal fail`,
        );
      }
    },
  },
  {
    id: "executor.limits.too-large",
    level: "must",
    after: [HS],
    async run(context) {
      const max = context.handshake?.maxBodyBytes;
      if (max === undefined) {
        return { skip: "the handshake does not say maxBodyBytes" };
      }
      if (max > 16 * 1024 * 1024) {
        return { skip: `maxBodyBytes is ${max}, above what the kit sends` };
      }
      const job = invokeJob(
        context.client,
        context.echoName,
        "x".repeat(max + 1),
      );
      const envelope = invokeEnvelope(context.client, [job]);
      const answer = await answerTo(
        context,
        await post(context.client, envelope),
      );
      expectThat(
        answer.status === 413 && problemOf(answer) === "TOO_LARGE",
        () =>
          `a body of ${max + 1} bytes or more answered ${describe(answer)}, not 413 TOO_LARGE`,
      );
    },
  },
  {
    id: "executor.probe.healthz",
    level: "must",
    async run(context) {
      const answer = await answerTo(
        context,
        await get(context.client, { unsigned: true, path: "/healthz" }),
      );
      expectThat(
        answer.status === 200,
        () => `GET /healthz answered ${describe(answer)}`,
      );
      expectThat(
        bodyOf(answer).ok === true,
        () => `/healthz answered ${answer.text}, not {"ok":true}`,
      );
    },
  },
  {
    id: "executor.probe.readyz",
    level: "must",
    async run(context) {
      const answer = await answerTo(
        context,
        await get(context.client, { unsigned: true, path: "/readyz" }),
      );
      const body = bodyOf(answer);
      expectThat(
        (answer.status === 200 && body.ready === true) ||
          (answer.status === 503 && typeof body.reason === "string"),
        () => `GET /readyz answered ${describe(answer)}`,
      );
      return answer.status === 200
        ? "ready"
        : `not ready: ${String(body.reason)}`;
    },
  },
];

/** The `http` binding. */
export const httpBinding: ConformanceBinding = {
  binding: "http",
  checks,
};
