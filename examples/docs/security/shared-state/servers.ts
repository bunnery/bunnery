import { createCache, sqliteDriver } from "@kingsleyweb/bun-cache";
import { createSecurity } from "@kingsleyweb/bun-security";
import { withSecurity } from "@kingsleyweb/bun-security/serve";
import { cacheStore } from "@kingsleyweb/bun-security/stores";

async function startServer(name: string) {
  const cache = createCache({
    driver: sqliteDriver({ path: "security.sqlite" }),
  });
  const security = createSecurity({
    policy: {
      internal: false,
      limits: [{ id: "visits", limit: 3, window: "1m" }],
    },
    store: cacheStore(cache),
    secret: "replace-me-with-32-random-characters",
  });
  await security.ready();
  const hello = () => new Response(`Server ${name} says hi`);
  return Bun.serve({
    port: 0,
    fetch: withSecurity(security, hello),
  });
}

const a = await startServer("A");
const b = await startServer("B");
const servers = [a, b];

for (let visit = 1; visit <= 6; visit++) {
  const server = servers[(visit - 1) % 2];
  const response = await fetch(server.url);
  const answer = response.ok
    ? await response.text()
    : `${response.status} ${response.statusText}`;
  console.log(`Visit ${visit}: ${answer}`);
}

for (const server of servers) await server.stop();
