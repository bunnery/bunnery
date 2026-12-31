import { createCache, sqliteDriver } from "@bunnery/cache";
import { createSecurity } from "@bunnery/security";
import { withSecurity } from "@bunnery/security/serve";
import { cacheStore } from "@bunnery/security/stores";

// The port to listen on: `bun server.ts 4000`.
const port = Number(Bun.argv[2] ?? 3000);

// One file both servers open. With servers on several
// machines, use Redis or Postgres instead.
const driver = sqliteDriver({ path: "security.sqlite" });
const store = cacheStore(createCache({ driver }));

const security = createSecurity({
  store,
  // The same secret in every server sharing the store.
  secret: "replace-me-with-32-random-characters",
  policy: {
    limits: [
      {
        id: "search",
        limit: 10,
        window: "1m",
        key: "ip",
        // Counted here at once, synced every 250 ms.
        state: "hybrid",
      },
    ],
  },
});
await security.ready();

function search() {
  return new Response(`Results from ${port}\n`);
}

const server = Bun.serve({
  port,
  fetch: withSecurity(security, search, {
    trustProxy: "loopback",
  }),
});

console.log(`Listening on ${server.url}`);
