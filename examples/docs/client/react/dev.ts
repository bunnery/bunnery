import page from "./index.html";
import { app } from "./app";

// The page at /, bundled by Bun on the first visit, and
// every other request sent to the API.
const server = Bun.serve({
  port: 3000,
  routes: { "/": page },
  fetch: (request) => app.fetch(request),
});
console.log(`Open ${server.url}`);
