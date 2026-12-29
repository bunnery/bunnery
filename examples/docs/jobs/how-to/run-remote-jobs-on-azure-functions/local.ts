import { handler } from "./executor";

// Calls the trigger as Azure does, on this machine.
const server = Bun.serve({
  port: 4000,
  fetch: async (request) => {
    const answer = await handler({
      method: request.method,
      url: request.url,
      headers: request.headers.entries(),
      arrayBuffer: () => request.arrayBuffer(),
    });
    return new Response(answer.body, {
      status: answer.status,
      headers: answer.headers,
    });
  },
});
console.log(`Function on ${server.url}`);
