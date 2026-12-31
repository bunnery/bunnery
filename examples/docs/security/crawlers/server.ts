import { createSecurity } from "@bunnery/security";
import type { SecurityPolicy } from "@bunnery/security";
import { crawlerFeeds, ipIntel } from "@bunnery/security/intel";
import { withSecurity } from "@bunnery/security/serve";

const policy: SecurityPolicy = {
  limits: [{ id: "visits", limit: 2, window: "1m" }],
  crawlers: { allow: ["google"], verify: "ranges" },
};

// Download Google's list of its crawlers' addresses.
const feeds = crawlerFeeds(policy.crawlers);
const intel = await ipIntel({ feeds });
await intel.refresh();

const security = createSecurity({ policy, intel });

const server = Bun.serve({
  port: 3000,
  fetch: withSecurity(security, () => new Response("Welcome!\n"), {
    trustProxy: "loopback",
  }),
});

console.log(`Listening on ${server.url}`);
