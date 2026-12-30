import type { RemoteJobHandler } from "../../remote/executor/types";
import { createRemoteExecutor } from "../../remote/executor/executor";
import { randomHex } from "./run";
import { readLogValue } from "../redact";

/**
 * A local stand-in for the platform an execute provider carries requests
 * through: an HTTP server on a loopback port whose far side is a real
 * remote executor running three handlers the kit drives: `echo` answers its
 * data, `slow` waits `data.ms` (200 by default, cut short by the attempt's
 * signal), `stream` logs a line and waits `data.ms` (400) before it answers.
 */

/** A failure of the platform itself (not of the executor behind it) the fake can answer with. */
export type ExecuteFault = "auth" | "throttled" | "misconfigured" | "transient";

/**
 * The header the fake's generic fault renderings carry, naming the fault.
 * Internal: the `faults` option is how a test renders a platform's failures
 * the way that platform does.
 */
export const FAKE_FAULT_HEADER = "x-fake-platform-error";

/** What {@link fakeExecutePlatform} takes. */
export interface FakeExecutePlatformOptions {
  /**
   * Turns a request as the platform receives it into the request the
   * executor gets: the inverse of the provider's wrapping (an invoke API's
   * payload unpacked into a `Request`, say). Defaults to the request as it
   * came, for a platform that forwards HTTP (a function URL, a gateway).
   */
  unwrap?: (request: Request) => Request | Promise<Request>;
  /**
   * Turns the executor's response into what the platform sends back (an
   * invoke API's payload, say). Defaults to the response as it is.
   */
  wrap?: (response: Response, request: Request) => Response | Promise<Response>;
  /** The platform's real limits, for the truthfulness checks. */
  limits?: {
    /** The longest one invocation may run, in ms. */
    maxDurationMs?: number;
    /** The largest request the platform carries, in bytes. */
    maxMessageBytes?: number;
    /** The most invocations in flight the platform allows. */
    maxConcurrency?: number;
  };
  /**
   * How the platform answers each of its own failures: the supported way
   * to make the fake fail the way a real platform does (its status, its
   * headers, its body), so the provider is tested against that shape. A
   * fault without one gets a generic rendering: `auth` 403, `throttled` 429
   * with `Retry-After: 1`, `misconfigured` 404, `transient` 503, each with
   * an `x-fake-platform-error: <fault>` header and a JSON body
   * `{ "error": { "code", "message" } }`.
   */
  faults?: Partial<
    Record<ExecuteFault, (request: Request) => Response | Promise<Response>>
  >;
  /** The executor's own body cap, in bytes. Defaults to the executor's default (1 MiB). */
  executorMaxBodyBytes?: number;
  /**
   * `true` when the platform is the executor's own HTTP endpoint, reached
   * directly (a URL, no invoke API in between): it then has no failures of
   * its own, and the kit's platform-failure check is skipped. Defaults to
   * `false`.
   */
  passThrough?: boolean;
}

/** One request the fake received. */
export interface ExecuteRequestRecord {
  /** The URL it was sent to. */
  readonly url: string;
  /** Its headers, as the executor received them. */
  readonly headers: Headers;
  /** Its body, as the executor received it. */
  readonly body: Uint8Array;
  /** Whether a fault answered it, rather than the executor. */
  readonly faulted: boolean;
}

/** One answer the executor gave, before the platform wrapped it. */
export interface ExecuteResponseRecord {
  /** The status. */
  readonly status: number;
  /** The body, when it was read whole (not a stream). */
  readonly body?: Uint8Array;
}

/** A fake execute platform. */
export interface FakeExecutePlatform {
  /** Where it listens: give it to the provider's config as the platform's address. */
  readonly url: string;
  /** The secret the executor behind it verifies with. */
  readonly secret: string;
  /** The platform's real limits, as given. */
  readonly limits: NonNullable<FakeExecutePlatformOptions["limits"]>;
  /** The executor's body cap, in bytes. */
  readonly executorMaxBodyBytes: number;
  /** Whether the platform is the executor's own endpoint, with no failures of its own. */
  readonly passThrough: boolean;
  /** Makes the next call(s) fail the way the platform itself fails. */
  inject: (fault: ExecuteFault, times?: number) => void;
  /** Makes the next call(s) answer with this status as the executor would (a problem body, unsigned). */
  answer: (status: number, times?: number) => void;
  /** Flips one byte of the next answer's body on its way back. */
  tamper: (times?: number) => void;
  /** Every request received, in order. */
  requests: () => readonly ExecuteRequestRecord[];
  /** Every answer the executor gave, in order. */
  responses: () => readonly ExecuteResponseRecord[];
  /** The most requests the executor held at once. */
  peakInFlight: () => number;
  /** Stops the server. */
  close: () => Promise<void>;
}

/** The handler names the fake's executor runs. */
export const FAKE_HANDLERS = {
  /** Answers its data. */
  echo: "echo",
  /** Waits `data.ms` (default 200), then answers its data. Honours the attempt's signal. */
  slow: "slow",
  /** Logs a line, waits `data.ms` (default 400), then answers. */
  stream: "stream",
} as const;

/** Waits `ms`, or until `signal` aborts. */
async function pause(ms: number, signal: AbortSignal): Promise<void> {
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });
}

/** A whole-number wait from a job's data, or `fallback`. */
function msOf<TData>(data: TData, fallback: number): number {
  const ms =
    typeof data === "object" && data !== null
      ? readLogValue(Reflect.get(data, "ms"))
      : undefined;
  return typeof ms === "number" && Number.isFinite(ms) && ms >= 0
    ? ms
    : fallback;
}

/** A generic rendering of a platform failure. */
function genericFault(fault: ExecuteFault): Response {
  const status = {
    auth: 403,
    throttled: 429,
    misconfigured: 404,
    transient: 503,
  }[fault];
  return Response.json(
    {
      error: {
        code: fault,
        message: `the fake platform's ${fault} failure`,
      },
    },
    {
      status,
      headers: {
        [FAKE_FAULT_HEADER]: fault,
        ...(fault === "throttled" ? { "retry-after": "1" } : {}),
      },
    },
  );
}

/**
 * Starts a fake execute platform on a loopback port, in front of a real
 * remote executor with the {@link FAKE_HANDLERS}.
 */
export function fakeExecutePlatform(
  options: FakeExecutePlatformOptions = {},
): FakeExecutePlatform {
  const secret = `fake-execute-${randomHex(16)}`;
  const executorMaxBodyBytes = options.executorMaxBodyBytes ?? 1_048_576;
  const handlers: Record<string, RemoteJobHandler> = {
    [FAKE_HANDLERS.echo]: (job) => job.data,
    [FAKE_HANDLERS.slow]: async (job, ctx) => {
      await pause(msOf(job.data, 200), ctx.signal);
      return job.data;
    },
    [FAKE_HANDLERS.stream]: async (job, ctx) => {
      await ctx.log("started");
      await pause(msOf(job.data, 400), ctx.signal);
      return job.data;
    },
  };
  const handle = createRemoteExecutor({
    handlers,
    secret,
    name: "fake-execute",
    maxBodyBytes: executorMaxBodyBytes,
  });
  const faults: ExecuteFault[] = [];
  const statuses: number[] = [];
  let tampers = 0;
  const requests: ExecuteRequestRecord[] = [];
  const responses: ExecuteResponseRecord[] = [];
  let inFlight = 0;
  let peak = 0;
  const unwrap = options.unwrap ?? ((request: Request) => request);
  const wrap = options.wrap ?? ((response: Response) => response);

  const serve = async (incoming: Request): Promise<Response> => {
    const request = await unwrap(incoming);
    const body = new Uint8Array(await request.arrayBuffer());
    const fault = faults.shift();
    const status = fault === undefined ? statuses.shift() : undefined;
    requests.push({
      url: request.url,
      headers: new Headers(request.headers),
      body,
      faulted: fault !== undefined || status !== undefined,
    });
    if (fault !== undefined) {
      const render = options.faults?.[fault];
      return render === undefined
        ? genericFault(fault)
        : await render(incoming);
    }
    if (status !== undefined) {
      return await wrap(
        Response.json(
          { type: "about:blank", title: "injected", status },
          {
            status,
            headers: { "content-type": "application/problem+json" },
          },
        ),
        incoming,
      );
    }
    const cap = options.limits?.maxConcurrency;
    if (cap !== undefined && inFlight >= cap) {
      // The platform's own concurrency limit, as a throttle.
      const render = options.faults?.throttled;
      return render === undefined
        ? genericFault("throttled")
        : await render(incoming);
    }
    inFlight += 1;
    peak = Math.max(peak, inFlight);
    try {
      const answer = await handle(
        new Request(request.url, {
          method: request.method,
          headers: request.headers,
          ...(request.method === "GET" || request.method === "HEAD"
            ? {}
            : { body }),
        }),
      );
      const type = answer.headers.get("content-type") ?? "";
      if (
        type.startsWith("text/event-stream") ||
        type.startsWith("application/x-ndjson")
      ) {
        responses.push({ status: answer.status });
        return await wrap(answer, incoming);
      }
      let bytes = new Uint8Array(await answer.arrayBuffer());
      responses.push({ status: answer.status, body: bytes });
      if (tampers > 0 && bytes.length > 0) {
        tampers -= 1;
        bytes = bytes.slice();
        // The byte after the first quote: inside the JSON, so still JSON.
        const at = bytes.indexOf(0x22) + 1;
        bytes[at] ^= 0x01;
      }
      return await wrap(
        new Response(bytes, { status: answer.status, headers: answer.headers }),
        incoming,
      );
    } finally {
      inFlight -= 1;
    }
  };

  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    idleTimeout: 60,
    fetch: serve,
  });
  return {
    url: `http://127.0.0.1:${server.port}/`,
    secret,
    limits: { ...options.limits },
    executorMaxBodyBytes,
    passThrough: options.passThrough ?? false,
    inject: (fault, times = 1) => {
      for (let i = 0; i < times; i++) {
        faults.push(fault);
      }
    },
    answer: (status, times = 1) => {
      for (let i = 0; i < times; i++) {
        statuses.push(status);
      }
    },
    tamper: (times = 1) => {
      tampers += times;
    },
    requests: () => requests,
    responses: () => responses,
    peakInFlight: () => peak,
    close: async () => {
      await server.stop(true);
    },
  };
}
