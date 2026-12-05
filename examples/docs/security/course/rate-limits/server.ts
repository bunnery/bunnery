import { handler } from "./app";

const server = Bun.serve({ port: 3000, fetch: handler });

console.log(`Listening on ${server.url}`);
