import process from "node:process";
import worker from "./executor";

const secret =
  process.env.BUN_JOBS_SECRET ?? "replace-me-with-32-random-characters";
const env = { BUN_JOBS_SECRET: secret };
// Cloudflare keeps the Worker alive for what it hands here.
const ctx = { waitUntil: () => {} };

// Calls the Worker as Cloudflare does, on this machine.
const server = Bun.serve({
  port: 4000,
  fetch: (request) => worker.fetch(request, env, ctx),
});
console.log(`Worker on ${server.url}`);
