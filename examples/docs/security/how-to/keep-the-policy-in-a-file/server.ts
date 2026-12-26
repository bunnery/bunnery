import { createSecurity } from "@bunnery/security";
import { policyFile } from "@bunnery/security/store";
import { withSecurity } from "@bunnery/security/serve";

const security = createSecurity({
  policy: {
    store: policyFile("./security.json"),
    lastKnownGood: "./security.last-good.json",
  },
});
await security.ready(); // the file's policy is in force

const app = () => new Response("Hello!\n");

const server = Bun.serve({
  port: 3000,
  fetch: withSecurity(security, app, { trustProxy: "loopback" }),
});

console.log(`Listening on ${server.url}`);
