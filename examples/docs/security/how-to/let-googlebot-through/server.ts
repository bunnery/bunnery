import type { BunRequest } from "@kingsleyweb/bun-common";
import { BunHttpAdapter } from "@kingsleyweb/bun-common";
import { createSecurity } from "@kingsleyweb/bun-security";
import type { SecurityPolicy } from "@kingsleyweb/bun-security";
import { installSecurity } from "@kingsleyweb/bun-security/http";
import { crawlerFeeds, ipIntel } from "@kingsleyweb/bun-security/intel";

const policy: SecurityPolicy = {
  // Five missing pages in a minute: a scanner. Ban it.
  countedRules: [
    {
      id: "dead-links",
      event: "route.notFound",
      threshold: 5,
      window: "1m",
      duration: "1h",
    },
  ],
  crawlers: { allow: ["google"] },
};

// Download Google's list of its crawlers' addresses.
const feeds = crawlerFeeds(policy.crawlers);
const intel = await ipIntel({ feeds });
await intel.refresh();

const security = createSecurity<BunRequest>({
  policy,
  intel,
});

const app = new BunHttpAdapter();
app.set("trust proxy", "loopback");
await installSecurity(app, security); // before your routes

app.get("/", (req, res) => res.send("Welcome!\n"));

await app.listen(3000);
console.log("Listening on http://localhost:3000/");
