import type { ProviderErrorKind } from "@bunnery/jobs/provider";
import {
  defineComputeProvider,
  exchangeTransport,
  ProviderError,
} from "@bunnery/jobs/provider";
import { readResult, toEvent, toResponse } from "./event";

interface FnConfig {
  /** The platform's API: `https://api.example.com/`. */
  api: string;
  /** The function to call, by its name on the platform. */
  fn: string;
  /** The platform's API key. */
  key: string;
}

/** How the worker counts each refusal of the platform. */
function kindOf(status: number): ProviderErrorKind {
  if (status === 401 || status === 403) return "auth";
  if (status === 404) return "misconfigured";
  if (status === 429) return "throttled";
  return "transient";
}

/** The platform's own failure, as a `ProviderError`. */
function refusal(response: Response): ProviderError {
  const { status } = response;
  const after = response.headers.get("retry-after");
  const retryAfterMs = Number(after) * 1000;
  const retry = after === null ? {} : { retryAfterMs };
  const message = `the platform answered ${status}`;
  return new ProviderError(message, kindOf(status), {
    status,
    ...retry,
  });
}

// The worker's side: each attempt, as a call.
export const myFunctions = defineComputeProvider<FnConfig>({
  name: "my-functions",
  version: "1.0.0",
  kind: "my-functions",
  apiVersion: { core: "0.1", execute: "0.2" },
  secrets: ["key"],
  execute: (config) =>
    exchangeTransport({
      binding: "my-functions",
      // The same limits as the adapter's.
      maxDurationMs: 60_000,
      maxMessageBytes: 262_144,
      streaming: false,
      confidential: true,
      locate: () => {
        const path = `functions/${config.fn}`;
        const url = new URL(path, config.api).href;
        const label = `my-functions:${config.fn}`;
        return Promise.resolve({ url, label });
      },
      send: async (request, ctx) => {
        const to = `${ctx.endpoint.url}/invoke`;
        const invoke = new Request(to, {
          method: "POST",
          headers: {
            authorization: `Bearer ${config.key}`,
            "content-type": "application/json",
          },
          body: JSON.stringify(await toEvent(request)),
        });
        const response = await ctx.fetch(invoke, {
          signal: ctx.signal,
        });
        if (!response.ok) {
          throw refusal(response);
        }
        const result: unknown = await response.json();
        return toResponse(readResult(result));
      },
    }),
});
