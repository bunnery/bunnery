import { createSecurity } from "@bunnery/security";
import { withSecurity } from "@bunnery/security/serve";

const security = createSecurity({
  policy: {
    shape: {
      // The names this service answers to, in lower case,
      // with the port when it is not 80 or 443.
      hosts: ["shop.example.com", "localhost:3000"],
    },
  },
});

const home = () => new Response("Welcome to the shop");

const server = Bun.serve({
  port: 3000,
  fetch: withSecurity(security, home),
});
console.log(`Listening on ${server.url}`);
