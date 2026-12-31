import { BunQueueWorker } from "@bunnery/jobs";
import { createSecurity } from "@bunnery/security";
import { analyticsMaintenance } from "@bunnery/security/analytics";
import { ipIntel, torExitFeed } from "@bunnery/security/intel";
import { withSecurity } from "@bunnery/security/serve";
import { sqliteStore } from "@bunnery/security/store";
import type { UpkeepReport } from "./upkeep";
import { jobs } from "./upkeep";

const intel = await ipIntel({
  // Your feed's URL: TOR_BULK_EXIT_LIST_URL in production.
  feeds: [torExitFeed({ url: "http://localhost:4000/" })],
  // The last good copy, read back when the server starts.
  dir: "./ranges",
});

// The store the analytics counters are kept in.
const store = sqliteStore({ path: "security.sqlite" });
await store.connect();
const maintenance = analyticsMaintenance(store);

// The job: fetch the lists, then roll up the analytics.
async function refresh(): Promise<UpkeepReport> {
  const feeds = await intel.refresh({ force: true });
  const report = await maintenance.run();
  const rolledUp = report.rolledUp["minute>hour"];
  return { feeds: [...feeds], rolledUp };
}
const worker = new BunQueueWorker("upkeep", refresh, jobs);
void worker.run();

const fromTor = { class: { equals: "tor" } };
const login = { path: { prefix: "/login" } };
const security = createSecurity({
  intel,
  policy: {
    requestRules: {
      rules: [
        {
          id: "no-tor-logins",
          when: { all: [fromTor, login] },
          action: "block",
        },
      ],
    },
  },
});

const app = () => new Response("Hello!\n");
const server = Bun.serve({
  port: 3000,
  fetch: withSecurity(security, app, { trustProxy: "loopback" }),
});
console.log(`Listening on ${server.url}`);
