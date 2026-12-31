import type { FakeExecutePlatform } from "@bunnery/jobs/provider/testing";
import { fakeExecutePlatform } from "@bunnery/jobs/provider/testing";

/**
 * A fake of Acme's invoke API, for the execute kit: `POST
 * /v1/pools/<pool>/invoke` takes the executor's request as JSON, its body in
 * base64, behind the bearer token, and answers the executor's response the
 * same way. `fakeExecutePlatform` runs a real remote executor behind it and
 * does the bookkeeping: the requests it saw, the answers, faults and the
 * concurrency it measured.
 *
 * Each of Acme's own failures is rendered the way Acme renders it, so the
 * provider's error table is tested against Acme's real shapes. Keep them
 * faithful to the platform's documentation: a fake proves the provider
 * against the fake, never against Acme.
 */

/** The pool the fake runs an executor in. */
export const FAKE_INVOKE_POOL = "workers";

/** The token the fake accepts. The kit swaps in its own canary, and the fake follows it. */
export const FAKE_INVOKE_TOKEN = "acme-test-token-0123456789";

/** Acme's error body. */
function acmeError(
  status: number,
  code: string,
  headers: Record<string, string> = {},
): Response {
  return Response.json(
    { error: { code, message: `fake Acme: ${code}` } },
    { status, headers },
  );
}

/** What the invoke API takes: the provider's `InvokeRequest`. */
interface Invoke {
  /** The URL the worker addressed. */
  url: string;
  /** The method. */
  method: string;
  /** The headers, exactly as signed. */
  headers: [string, string][];
  /** The body, base64. */
  body: string;
}

/** Starts the fake on a free port. Close it after the test. */
export function acmeInvokeFake(): FakeExecutePlatform {
  return fakeExecutePlatform({
    // Acme's documented limits: the provider must declare no more.
    limits: {
      maxDurationMs: 300_000,
      maxMessageBytes: 1_048_576,
      maxConcurrency: 50,
    },
    unwrap: async (incoming) => {
      const path = new URL(incoming.url).pathname;
      if (path !== `/v1/pools/${FAKE_INVOKE_POOL}/invoke`) {
        throw new Error(`the fake has no route ${incoming.method} ${path}`);
      }
      if (
        !/^Bearer \S{8,}$/.test(incoming.headers.get("authorization") ?? "")
      ) {
        throw new Error("the fake was called without a bearer token");
      }
      const invoke = (await incoming.json()) as Invoke;
      return new Request(invoke.url, {
        method: invoke.method,
        headers: invoke.headers,
        body: Uint8Array.fromBase64(invoke.body),
      });
    },
    wrap: async (response) =>
      Response.json({
        status: response.status,
        headers: [...response.headers],
        body: new Uint8Array(await response.arrayBuffer()).toBase64(),
      }),
    faults: {
      auth: () => acmeError(401, "InvalidToken"),
      throttled: () => acmeError(429, "RateLimited", { "retry-after": "1" }),
      misconfigured: () => acmeError(404, "ExecutorNotDeployed"),
      transient: () => acmeError(503, "Unavailable"),
    },
  });
}
