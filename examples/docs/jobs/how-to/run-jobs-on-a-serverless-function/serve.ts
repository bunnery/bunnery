import handler from "./handler";

// Stands in for the platform on your own computer.
const server = Bun.serve({
  port: 3000,
  hostname: "127.0.0.1",
  idleTimeout: 255, // let a long job finish
  fetch: handler.fetch,
});
console.log(`Executor on ${server.url}`);
