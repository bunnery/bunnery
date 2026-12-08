import type { BunRequest } from "@bunnery/common";
import { BunHttpAdapter } from "@bunnery/common";
import { createSecurity } from "@bunnery/security";
import type { SecurityPolicy } from "@bunnery/security";
import { installSecurity } from "@bunnery/security/http";
import { crawlerFeeds, ipIntel } from "@bunnery/security/intel";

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
