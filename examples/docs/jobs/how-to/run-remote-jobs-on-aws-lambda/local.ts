import type { LambdaHttpEvent } from "@bunnery/jobs/adapters/lambda";
import { handler } from "./executor";

const path = "/2015-03-31/functions/greetings/invocations";

/** Whether `value` has the shape of Lambda's HTTP event. */
function isEvent(value: unknown): value is LambdaHttpEvent {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  return "requestContext" in value;
}

// Answers as Lambda's API does, on this machine. It checks
// no AWS signature: only the jobs' own signatures count.
const server = Bun.serve({
  port: 4000,
  fetch: async (request) => {
    const { pathname } = new URL(request.url);
    if (pathname !== path) {
      return new Response("Not Found", { status: 404 });
    }
    const event: unknown = await request.json();
    if (!isEvent(event)) {
      return new Response("Bad Request", { status: 400 });
    }
    return Response.json(await handler(event));
  },
});
console.log(`Lambda API on ${server.url}`);
