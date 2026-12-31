import process from "node:process";
import { createRemoteExecutor } from "@bunnery/jobs/remote";

const secret =
  process.env.EXECUTOR_SECRET ?? "replace-me-with-32-random-characters";
// The gateway's own token, which has nothing to do with the secret.
const token = process.env.GATEWAY_TOKEN ?? "gateway-token-not-a-real-one";

const executor = createRemoteExecutor({
  secret,
  handlers: {
    resize: async (job) => `${job.id} resized`,
  },
});

// Stands in for an API gateway: it lets a request through
// only with its token, then hands it to the executor.
const server = Bun.serve({
  port: 4000,
  async fetch(request) {
    if (request.headers.get("authorization") !== `Bearer ${token}`) {
      return new Response("Unauthorized", {
        status: 401,
        headers: { "www-authenticate": "Bearer" },
      });
    }
    return await executor(request);
  },
});
console.log(`Gateway on ${server.url}`);
