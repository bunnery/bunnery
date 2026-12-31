import { createSecurity } from "@bunnery/security";
import { withSecurity } from "@bunnery/security/serve";
import { sqliteStore } from "@bunnery/security/store";

// The engine follows the shop's published versions.
const security = createSecurity({
  policy: {
    store: sqliteStore({ path: "security.sqlite" }),
    id: "shop",
  },
});
await security.ready();

function shop() {
  const version = security.status().policySource?.version;
  return new Response(`Welcome (policy ${version})\n`);
}

const server = Bun.serve({
  port: 3000,
  fetch: withSecurity(security, shop, { trustProxy: "loopback" }),
});
console.log(`Listening on ${server.url}`);
