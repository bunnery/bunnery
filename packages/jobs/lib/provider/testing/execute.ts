import type { ProviderCallContext } from "../context";
import type { ComputeProvider, ConfiguredProvider } from "../define";
import type {
  ExecuteCallContext,
  ExecuteEndpoint,
  ExecuteFacet,
} from "../execute";
import type { ExecuteFault, FakeExecutePlatform } from "./executeFake";
import type { ConformanceCheck, ConformanceReport } from "./report";
import { createTestLogger } from "@bunnery/common";
import { REMOTE_HEADERS } from "../../remote/constants";
import { STREAM_ACCEPT } from "../../remote/protocol/http-stream";
import {
  invokeEnvelope,
  invokeJob,
  post,
  protocolClient,
  read,
} from "../../remote/testing/client";
import { ConfigError } from "../../shared/errors";
import { providerCallContext } from "../context";
import { providerErrorFacts } from "../errors";
import { COMPUTE_PROVIDER_API } from "../version";
import { isComputeProvider } from "./conformance";
import { FAKE_HANDLERS } from "./executeFake";
import { buildReport } from "./report";
import { describeThrown } from "./run";
import { readLogValue } from "../redact";
import type { LogValue } from "../../shared/logger";
import { configureProvider } from "../define";

/**
 * The execute kit, host side: runs a provider's execute facet against a
 * fake of its platform ({@link fakeExecutePlatform}) whose far side is a
 * real remote executor, and reports every check in a fixed order.
 *
 * The facet only moves bytes: every request the kit hands it is already
 * signed, and every answer is verified, so these checks are about whether
 * the bytes arrive unchanged, whether failures come back as the right
 * thing, and whether what the facet declares is true of the platform.
 */

/** What {@link runExecuteConformance} takes. */
export interface ExecuteConformanceOptions<TInput> {
  /** The config to configure the provider with, when it is not configured yet. */
  config?: TInput;
  /** The fake the provider's config points at. */
  platform: FakeExecutePlatform;
  /** Checks to skip, each with a reason printed in the report. */
  skip?: readonly {
    /** The check's id. */
    id: string;
    /** Why, for the report. */
    reason: string;
  }[];
  /** The longest one call may take, in ms. Defaults to `10_000`. */
  timeoutMs?: number;
}

/** Every check, in report order, with its level. */
const CHECKS: readonly (readonly [string, ConformanceCheck["level"]])[] = [
  ["execute.config.accepts", "must"],
  ["execute.shape.members", "must"],
  ["execute.locate.answers", "must"],
  ["execute.bytes.unchanged", "must"],
  ["execute.bytes.near-limit", "must"],
  ["execute.response.unchanged", "must"],
  ["execute.response.tamper-visible", "must"],
  ["execute.statuses.executor-answers", "must"],
  ["execute.statuses.platform-failures", "must"],
  ["execute.limits.declared", "must"],
  ["execute.limits.abort", "must"],
  ["execute.streaming.live", "must"],
  ["execute.concurrency.in-flight", "must"],
  ["execute.probe.answers", "should"],
];

/** The checks that need an exchange (`send`). */
const EXCHANGE_GROUPS = [
  "execute.bytes.",
  "execute.response.",
  "execute.statuses.",
  "execute.limits.abort",
  "execute.streaming.",
  "execute.concurrency.",
];

/** Data that is not ASCII, for the bytes check. */
const BYTES_DATA = { text: "żółw ✓ ünïcødé 🐢", n: 1 };

/** The executor statuses a facet must return as responses, not throw. */
const EXECUTOR_STATUSES = [401, 404, 429, 503] as const;

/** The platform failures, and the ProviderError kind each must become. */
const PLATFORM_FAILURES: readonly ExecuteFault[] = [
  "auth",
  "throttled",
  "misconfigured",
  "transient",
];

/** The most calls the concurrency check sends at once. */
const MAX_CONCURRENT = 16;

/** Thrown inside a check to fail it with `detail`. */
class Failed extends Error {}

/** Fails the check unless `condition` holds. */
function expect(condition: boolean, detail: () => string): asserts condition {
  if (!condition) {
    throw new Failed(detail());
  }
}

/** Two byte arrays are equal. */
function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, at) => byte === b[at]);
}

/** Whether an execute facet is an exchange with its `send`. */
function hasSend(
  facet: ExecuteFacet,
): facet is ExecuteFacet & { send: NonNullable<ExecuteFacet["send"]> } {
  return typeof facet.send === "function";
}

/** An envelope's id, when it is a string. */
function readEnvelopeId(id: unknown): string | undefined {
  return typeof id === "string" ? id : undefined;
}

/**
 * Reads the first outcome of an invoke's answer: its `op` and `result`, as
 * far as the checks look, or `undefined` when the answer has none.
 */
function readFirstOutcome(
  body: unknown,
): { op: LogValue; result: LogValue } | undefined {
  if (typeof body !== "object" || body === null) {
    return undefined;
  }
  const outcomes = readLogValue(Reflect.get(body, "outcomes"));
  const first = Array.isArray(outcomes) ? readLogValue(outcomes[0]) : undefined;
  if (typeof first !== "object" || first === null) {
    return undefined;
  }
  return {
    ...first,
    op: readLogValue(Reflect.get(first, "op")),
    result: readLogValue(Reflect.get(first, "result")),
  };
}

/**
 * Runs the execute facet of `provider` against `platform`. Never throws for
 * a failing provider: that is what the report says.
 *
 * @throws {ConfigError} when `platform` is missing, or `provider` is
 *   neither a provider nor a configured one with an execute facet.
 */
export async function runExecuteConformance<TInput, TConfig>(
  provider:
    | ComputeProvider<TInput, TConfig, boolean, boolean>
    | ConfiguredProvider<TConfig>,
  options: ExecuteConformanceOptions<TInput>,
): Promise<ConformanceReport> {
  // Required by the type; a caller in JavaScript can still leave it out.
  if (Reflect.get(options, "platform") === undefined) {
    throw new ConfigError(
      "runExecuteConformance: platform is required: a fakeExecutePlatform()",
    );
  }
  const { platform } = options;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const checks = new Map<string, ConformanceCheck>(
    CHECKS.map(([id, level]) => [id, { id, level, status: "skip" }]),
  );
  const skipped = new Map(
    (options.skip ?? []).map((entry) => [entry.id, entry.reason]),
  );
  const reached = new Set<string>();
  const set = (
    id: string,
    status: ConformanceCheck["status"],
    detail?: string,
  ): void => {
    const check = checks.get(id)!;
    reached.add(id);
    check.status =
      status === "fail" && check.level === "should" ? "warn" : status;
    if (detail === undefined) {
      delete check.detail;
    } else {
      check.detail = detail;
    }
  };
  const skipWhere = (prefixes: readonly string[], detail: string): void => {
    for (const id of checks.keys()) {
      if (
        !reached.has(id) &&
        prefixes.some((prefix) => id.startsWith(prefix))
      ) {
        set(id, "skip", detail);
      }
    }
  };
  /** Runs one check unless skipped, turning a throw into its failure. */
  const check = async (
    id: string,
    body: () => string | undefined | void | Promise<string | undefined | void>,
  ): Promise<void> => {
    if (reached.has(id)) {
      return;
    }
    const reason = skipped.get(id);
    if (reason !== undefined) {
      set(id, "skip", `skipped: ${reason}`);
      return;
    }
    try {
      const detail = await body();
      set(id, "pass", detail ?? undefined);
    } catch (error) {
      if (error instanceof Skip) {
        set(id, "skip", error.message);
        return;
      }
      set(
        id,
        "fail",
        error instanceof Failed ? error.message : describeThrown(error),
      );
    }
  };

  // Configuring the provider.
  let configured: ConfiguredProvider<TConfig> | undefined;
  const isUnconfigured = isComputeProvider(provider);
  if (!isUnconfigured) {
    if (
      typeof provider !== "object" ||
      provider === null ||
      typeof Reflect.get(provider, "provider") !== "object"
    ) {
      throw new ConfigError(
        "runExecuteConformance needs a provider from defineComputeProvider, or one configured",
      );
    }
    configured = provider;
    set(
      "execute.config.accepts",
      "skip",
      "a configured provider: its config was validated when it was configured",
    );
  } else {
    await check("execute.config.accepts", async () => {
      try {
        const made = configureProvider(provider, options.config);
        await made.ready;
        configured = made;
      } catch (error) {
        throw new Failed(
          `the given config was refused: ${describeThrown(error)}`,
        );
      }
    });
  }
  const identity = isUnconfigured ? provider.definition : configured!.provider;
  const finish = (): ConformanceReport => {
    for (const id of checks.keys()) {
      if (!reached.has(id)) {
        set(id, "skip", "not reached");
      }
    }
    return buildReport(
      `${identity.name}@${identity.version}`,
      {
        declared: { ...identity.apiVersion },
        host: { ...COMPUTE_PROVIDER_API },
      },
      CHECKS.map(([id]) => checks.get(id)!),
    );
  };
  const facet = configured?.execute;
  if (facet === undefined) {
    skipWhere(
      ["execute."],
      configured === undefined
        ? "skipped: the provider could not be configured"
        : "skipped: the provider has no execute facet",
    );
    return finish();
  }

  const { logger } = createTestLogger();
  const context = (signal: AbortSignal): ProviderCallContext =>
    providerCallContext(signal, logger);
  const capabilities = facet.capabilities;

  // The registration check's rule: an exchange sends; a session opens when
  // the worker dials, and listens when the executors dial in (reverse).
  await check("execute.shape.members", () => {
    if (capabilities.shape === "exchange") {
      expect(
        typeof facet.send === "function" &&
          facet.open === undefined &&
          facet.listen === undefined,
        () => 'shape "exchange" needs send and no open or listen',
      );
    } else if (capabilities.direction === "reverse") {
      expect(
        typeof facet.listen === "function" &&
          facet.open === undefined &&
          facet.send === undefined,
        () =>
          'shape "session" with direction "reverse" needs listen and no open or send',
      );
    } else {
      expect(
        typeof facet.open === "function" &&
          facet.listen === undefined &&
          facet.send === undefined,
        () => 'shape "session" needs open and no send or listen',
      );
    }
  });

  // Where requests go.
  let endpoint: ExecuteEndpoint = { url: platform.url };
  const locate = facet.locate;
  if (locate === undefined) {
    set(
      "execute.locate.answers",
      "skip",
      "the facet has no locate: the target's url is used",
    );
  } else {
    await check("execute.locate.answers", async () => {
      const first = await withTimeout(
        timeoutMs,
        async (signal) => await locate(context(signal)),
      );
      expect(
        typeof first === "object" &&
          first !== null &&
          typeof first.url === "string",
        () => `locate answered ${JSON.stringify(first)}, not { url }`,
      );
      const url = new URL(first.url);
      expect(
        url.username === "" && url.password === "",
        () => "the located URL carries credentials",
      );
      const again = await withTimeout(
        timeoutMs,
        async (signal) => await locate(context(signal)),
      );
      expect(
        again.url === first.url,
        () => `two locates answered ${first.url} and ${again.url}`,
      );
      endpoint = first;
    });
  }

  if (capabilities.shape !== "exchange" || !hasSend(facet)) {
    skipWhere(
      EXCHANGE_GROUPS,
      "a session transport: this kit's exchange checks do not apply to it",
    );
  } else {
    await exchangeChecks({
      facet,
      platform,
      endpoint,
      context,
      timeoutMs,
      check,
      set,
    });
  }

  await check("execute.limits.declared", () => {
    const problems: string[] = [];
    const real = platform.limits;
    const pairs = [
      ["maxDurationMs", capabilities.maxDurationMs, real.maxDurationMs],
      ["maxMessageBytes", capabilities.maxMessageBytes, real.maxMessageBytes],
      ["maxConcurrency", capabilities.maxConcurrency, real.maxConcurrency],
    ] as const;
    let compared = 0;
    for (const [name, declared, actual] of pairs) {
      if (actual === undefined) {
        continue;
      }
      compared += 1;
      if (declared === undefined) {
        if (name === "maxConcurrency") {
          problems.push(
            `the platform allows ${actual} in flight and the facet declares no maxConcurrency`,
          );
        }
      } else if (declared > actual) {
        problems.push(
          `${name} is declared ${declared}, above the platform's ${actual}`,
        );
      }
    }
    if (compared === 0) {
      throw new Skip("the fake was given no limits to compare against");
    }
    expect(problems.length === 0, () => problems.join("; "));
  });

  const probe = facet.probe;
  if (probe === undefined) {
    set("execute.probe.answers", "skip", "the facet has no probe");
  } else {
    await check("execute.probe.answers", async () => {
      const answer = await withTimeout(
        timeoutMs,
        async (signal) => await probe(context(signal)),
      );
      expect(
        typeof answer === "object" &&
          answer !== null &&
          typeof answer.ok === "boolean",
        () => `probe answered ${JSON.stringify(answer)}, not { ok }`,
      );
    });
  }
  return finish();
}

/** Thrown inside a check to skip it with a reason. */
class Skip extends Error {}

/** Runs `body` with a signal aborted after `ms`, failing if it takes longer. */
async function withTimeout<T>(
  ms: number,
  body: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Failed(`no answer within ${ms} ms`));
    }, ms);
  });
  try {
    return await Promise.race([body(controller.signal), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** What the exchange checks share. */
interface ExchangeRun {
  /** The facet, with its `send`. */
  facet: ExecuteFacet & { send: NonNullable<ExecuteFacet["send"]> };
  /** The fake. */
  platform: FakeExecutePlatform;
  /** Where requests go. */
  endpoint: ExecuteEndpoint;
  /** A call context on `signal`. */
  context: (signal: AbortSignal) => ProviderCallContext;
  /** The longest one call may take, in ms. */
  timeoutMs: number;
  /** Runs one check. */
  check: (
    id: string,
    body: () => string | undefined | void | Promise<string | undefined | void>,
  ) => Promise<void>;
  /** Records a check's outcome. */
  set: (
    id: string,
    status: ConformanceCheck["status"],
    detail?: string,
  ) => void;
}

/** The exchange checks: bytes, response, statuses, abort, streaming, concurrency. */
async function exchangeChecks(run: ExchangeRun): Promise<void> {
  const { facet, platform, endpoint, timeoutMs, check, set } = run;
  const client = protocolClient({
    url: endpoint.url,
    secret: platform.secret,
    fetch: async (request) =>
      await facet.send(request, callContext(run, "invoke", request.signal)),
    timeoutMs,
  });
  /** Sends `request` through the facet with a fresh deadline. */
  const send = async (request: Request, op = "invoke"): Promise<Response> =>
    await withTimeout(
      timeoutMs,
      async (signal) => await facet.send(request, callContext(run, op, signal)),
    );
  /** The single outcome of an invoke's answer. */
  const outcomeOf = async (response: Response) => {
    const answer = await read(client, response);
    const outcome = readFirstOutcome(answer.body);
    return { answer, outcome };
  };

  await check("execute.bytes.unchanged", async () => {
    const job = invokeJob(client, FAKE_HANDLERS.echo, BYTES_DATA);
    const envelope = invokeEnvelope(client, [job]);
    // Raw non-ASCII and CRLF line breaks in the body itself, both of which
    // a re-encoding or a text normalisation on the way would change.
    const text = JSON.stringify(envelope, null, 1).replaceAll("\n", "\r\n");
    const request = await post(client, text, {
      id: readEnvelopeId(envelope.id),
    });
    const sent = new Uint8Array(await request.clone().arrayBuffer());
    const before = platform.requests().length;
    const { answer, outcome } = await outcomeOf(await send(request));
    const received = platform.requests()[before];
    expect(received !== undefined, () => "no request reached the platform");
    expect(
      sameBytes(received.body, sent),
      () =>
        `the body reached the executor changed: ${sent.length} bytes sent, ${received.body.length} received`,
    );
    for (const name of [
      REMOTE_HEADERS.protocol,
      REMOTE_HEADERS.signature,
      REMOTE_HEADERS.id,
    ]) {
      expect(
        received.headers.get(name) === request.headers.get(name),
        () => `the ${name} header reached the executor changed or missing`,
      );
    }
    expect(
      answer.status === 200 && answer.signed,
      () =>
        `the executor answered ${answer.status}${answer.signed ? "" : ", unsigned"}`,
    );
    expect(
      outcome?.op === "result" &&
        JSON.stringify(outcome.result) === JSON.stringify(BYTES_DATA),
      () => `the echo answered ${JSON.stringify(outcome)}`,
    );
  });

  await check("execute.bytes.near-limit", async () => {
    const limit = Math.min(
      facet.capabilities.maxMessageBytes,
      platform.executorMaxBodyBytes,
      platform.limits.maxMessageBytes ?? Number.POSITIVE_INFINITY,
    );
    // Held by the job as its data, so the pad is set after measuring the rest.
    const padded = { pad: "" };
    const job = invokeJob(client, FAKE_HANDLERS.echo, padded);
    const envelope = invokeEnvelope(client, [job]);
    const base = new TextEncoder().encode(JSON.stringify(envelope)).length;
    padded.pad = "x".repeat(Math.max(0, limit - 1 - base));
    const text = JSON.stringify(envelope);
    const request = await post(client, text, {
      id: readEnvelopeId(envelope.id),
    });
    const size = new TextEncoder().encode(text).length;
    const { answer, outcome } = await outcomeOf(await send(request));
    expect(
      answer.status === 200 && outcome?.op === "result",
      () =>
        `a ${size}-byte request (1 under the limit of ${limit}) answered ${answer.status}`,
    );
    return `${size} bytes`;
  });

  await check("execute.response.unchanged", async () => {
    const job = invokeJob(client, FAKE_HANDLERS.echo, BYTES_DATA);
    const envelope = invokeEnvelope(client, [job]);
    const request = await post(client, envelope);
    const before = platform.responses().length;
    const response = await send(request);
    const bytes = new Uint8Array(await response.clone().arrayBuffer());
    const original = platform.responses()[before]?.body;
    expect(original !== undefined, () => "the executor gave no answer");
    expect(
      sameBytes(bytes, original),
      () =>
        `the answer reached the worker changed: ${original.length} bytes answered, ${bytes.length} returned`,
    );
    const answer = await read(client, response);
    expect(answer.signed, () => "the answer no longer verifies");
  });

  await check("execute.response.tamper-visible", async () => {
    platform.tamper();
    const job = invokeJob(client, FAKE_HANDLERS.echo, BYTES_DATA);
    const answer = await read(
      client,
      await send(await post(client, invokeEnvelope(client, [job]))),
    );
    expect(
      !answer.signed,
      () =>
        "an answer the platform changed on its way back still verified: does the facet rebuild or re-sign answers?",
    );
  });

  await check("execute.statuses.executor-answers", async () => {
    const problems: string[] = [];
    for (const status of EXECUTOR_STATUSES) {
      platform.answer(status);
      const job = invokeJob(client, FAKE_HANDLERS.echo, null);
      try {
        const response = await send(
          await post(client, invokeEnvelope(client, [job])),
        );
        await response.arrayBuffer();
        if (response.status !== status) {
          problems.push(
            `the executor's ${status} came back as ${response.status}`,
          );
        }
      } catch (error) {
        problems.push(
          `the executor's ${status} was thrown (${describeThrown(error)}), not returned as a Response`,
        );
      }
    }
    expect(problems.length === 0, () => problems.join("; "));
  });

  if (platform.passThrough) {
    set(
      "execute.statuses.platform-failures",
      "skip",
      "the platform is the executor's own endpoint, with no failures of its own",
    );
  } else {
    await check("execute.statuses.platform-failures", async () => {
      const problems: string[] = [];
      for (const fault of PLATFORM_FAILURES) {
        platform.inject(fault);
        const job = invokeJob(client, FAKE_HANDLERS.echo, null);
        try {
          const response = await send(
            await post(client, invokeEnvelope(client, [job])),
          );
          await response.arrayBuffer();
          problems.push(
            `the platform's ${fault} failure came back as a ${response.status} Response, not a ProviderError`,
          );
        } catch (error) {
          const facts = providerErrorFacts(error);
          if (facts === undefined) {
            problems.push(
              `the platform's ${fault} failure threw ${describeThrown(error)}, not a ProviderError`,
            );
          } else if (facts.kind !== fault) {
            problems.push(
              `the platform's ${fault} failure was a ProviderError of kind ${facts.kind}`,
            );
          }
        }
      }
      expect(problems.length === 0, () => problems.join("; "));
    });
  }

  await check("execute.concurrency.in-flight", async () => {
    const n = Math.min(
      MAX_CONCURRENT,
      facet.capabilities.maxConcurrency ?? MAX_CONCURRENT,
    );
    const answers = await Promise.allSettled(
      Array.from({ length: n }, async () => {
        const job = invokeJob(client, FAKE_HANDLERS.slow, { ms: 300 });
        return await outcomeOf(
          await send(await post(client, invokeEnvelope(client, [job]))),
        );
      }),
    );
    const problems = answers.flatMap((settled, at) =>
      settled.status === "rejected"
        ? [`call ${at + 1} threw ${describeThrown(settled.reason)}`]
        : settled.value.outcome?.op === "result"
          ? []
          : [`call ${at + 1} answered ${settled.value.answer.status}`],
    );
    expect(
      problems.length === 0,
      () => `${n} calls at once: ${problems.slice(0, 3).join("; ")}`,
    );
    return `${n} at once, ${platform.peakInFlight()} in flight at the peak`;
  });
  if (!facet.capabilities.streaming) {
    set(
      "execute.streaming.live",
      "skip",
      "the facet declares streaming: false",
    );
  } else {
    await check("execute.streaming.live", async () => {
      const job = invokeJob(client, FAKE_HANDLERS.stream, { ms: 800 });
      const request = await post(client, invokeEnvelope(client, [job]), {
        headers: { accept: STREAM_ACCEPT },
      });
      const started = performance.now();
      const response = await send(request);
      const body: AsyncIterable<Uint8Array> | null = response.body;
      expect(body !== null, () => "the streamed answer has no body");
      const decoder = new TextDecoder();
      let text = "";
      let firstFrameMs: number | undefined;
      for await (const value of body) {
        text += decoder.decode(value, { stream: true });
        if (firstFrameMs === undefined && /^data:/m.test(text)) {
          firstFrameMs = performance.now() - started;
        }
      }
      const endMs = performance.now() - started;
      expect(
        firstFrameMs !== undefined,
        () =>
          `no frame arrived (content-type ${response.headers.get("content-type")}): is the stream carried?`,
      );
      expect(
        firstFrameMs < endMs - 400,
        () =>
          `the first frame arrived at ${Math.round(firstFrameMs)} ms and the stream ended at ${Math.round(endMs)} ms: something on the way holds the frames back`,
      );
      return `first frame at ${Math.round(firstFrameMs)} ms, end at ${Math.round(endMs)} ms`;
    });
  }

  await check("execute.limits.abort", async () => {
    const job = invokeJob(client, FAKE_HANDLERS.slow, { ms: 5_000 });
    const request = await post(client, invokeEnvelope(client, [job]));
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 200);
    const started = performance.now();
    const settled = await Promise.race([
      facet.send(request, callContext(run, "invoke", controller.signal)).then(
        async (response) => {
          await response.arrayBuffer().catch(() => {});
          return "resolved" as const;
        },
        () => "rejected" as const,
      ),
      new Promise<"pending">((resolve) =>
        setTimeout(() => resolve("pending"), 3_000),
      ),
    ]);
    const tookMs = Math.round(performance.now() - started);
    expect(settled === "rejected", () =>
      settled === "pending"
        ? "a call whose signal aborted after 200 ms was still pending at 3 s: pass ctx.signal to the platform call"
        : `a call whose signal aborted after 200 ms resolved after ${tookMs} ms instead of rejecting`,
    );
    return `rejected after ${tookMs} ms`;
  });
}

/** An execute call context for one request. */
function callContext(
  run: Pick<ExchangeRun, "context" | "endpoint">,
  op: string,
  signal: AbortSignal,
): ExecuteCallContext {
  return { ...run.context(signal), kind: "job", endpoint: run.endpoint, op };
}
