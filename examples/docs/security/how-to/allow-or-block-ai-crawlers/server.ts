import { createSecurity } from "@bunnery/security";
import type { SecurityPolicy } from "@bunnery/security";
import { crawlerFeeds, ipIntel } from "@bunnery/security/intel";
import { withSecurity } from "@bunnery/security/serve";

const published = "https://openai.com/gptbot.json";
const ranges = Bun.env.GPTBOT_RANGES ?? published;

const policy: SecurityPolicy = {
  crawlers: {
    // Check each claimant against its crawler's address list.
    verify: "ranges",
    allow: ["google", "bing", "apple", "duckduckgo", "gptbot"],
    custom: [{ id: "gptbot", tokens: ["GPTBot"], ranges }],
  },
  requestRules: {
    rules: [
      {
        id: "no-ccbot",
        when: { header: "user-agent", contains: "CCBot" },
        action: "block",
      },
    ],
  },
};

const feeds = crawlerFeeds(policy.crawlers);
const intel = await ipIntel({ feeds });
await intel.refresh();
intel.start(); // downloads the lists again each day

const security = createSecurity({ policy, intel });

const site = () => new Response("An article\n");

const server = Bun.serve({
  port: 3000,
  fetch: withSecurity(security, site, { trustProxy: "loopback" }),
});

console.log(`Listening on ${server.url}`);
