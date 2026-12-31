import {
  defineComputeProvider,
  exchangeTransport,
  ProviderError,
} from "@bunnery/jobs/provider";

interface InvokeConfig {
  /** The function to invoke, by its name on the platform. */
  fn: string;
  /** The platform's API key. */
  key: string;
}

// What a package for a platform's invoke API would export.
export const invokeApi = defineComputeProvider<InvokeConfig>({
  name: "my-invoke-api",
  version: "1.0.0",
  kind: "invoke-api",
  apiVersion: { core: "0.1", execute: "0.2" },
  secrets: ["key"], // kept out of every log line
  execute: (config) =>
    exchangeTransport({
      binding: "invoke-api",
      maxDurationMs: 300_000, // the platform's own limits
      maxMessageBytes: 1_048_576,
      confidential: true, // https: on a real platform
      locate: async () => ({
        url: `http://127.0.0.1:4000/functions/${config.fn}`,
        label: `invoke-api:${config.fn}`,
      }),
      send: async (request, ctx) => {
        request.headers.set("authorization", `Bearer ${config.key}`);
        const response = await ctx.fetch(request, { signal: ctx.signal });
        // The platform refused its key: not the executor's answer.
        if (
          response.status === 401 &&
          response.headers.has("www-authenticate")
        ) {
          throw new ProviderError("the platform refused its key", "auth", {
            status: 401,
          });
        }
        return response;
      },
    }),
});
