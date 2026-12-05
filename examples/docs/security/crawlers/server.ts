import { createSecurity } from "@kingsleyweb/bun-security";
import type { SecurityPolicy } from "@kingsleyweb/bun-security";
import { crawlerFeeds, ipIntel } from "@kingsleyweb/bun-security/intel";
import { withSecurity } from "@kingsleyweb/bun-security/serve";

const policy: SecurityPolicy = {
  limits: [{ id: "visits", limit: 2, window: "1m" }],
  crawlers: { allow: ["google"] },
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
