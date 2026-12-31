import { createHash } from "node:crypto";
import { createCache, sqliteDriver } from "@bunnery/cache";
import { createSecurity } from "@bunnery/security";
import type { SecurityPolicy } from "@bunnery/security";
import { withSecurity } from "@bunnery/security/serve";
import { cacheStore } from "@bunnery/security/stores";

// Shop's token for calling accounts. In your app, a long
// random value from the environment of both.
export const shopToken = "replace-me-with-a-long-random-token";
const sha256 = (text: string) =>
  createHash("sha256").update(text).digest("hex");

// Accounts: three requests a minute for each visitor.
// Shop's calls count for the visitor they are made for.
const accounts: SecurityPolicy = {
  service: "accounts",
  limits: [
    {
      id: "per-visitor",
      limit: 3,
      window: "1m",
      key: ["ip"],
      appliesToServices: true,
    },
  ],
  serviceIdentity: {
    services: [
      {
        id: "shop",
        verifier: `sha256:${sha256(shopToken)}`,
        forwardsClientIp: true,
      },
    ],
  },
};

type Handler = (request: Request) => Response | Promise<Response>;

// One API. Each opens the store on its own, as each of
// your processes would.
export async function startApi(name: string, handler: Handler) {
  const driver = sqliteDriver({ path: "security.sqlite" });
  const cache = createCache({ driver });
  // How often it reads the bans the other APIs wrote.
  const store = cacheStore(cache, { pollInterval: "200ms" });
  const policy = name === "accounts" ? accounts : { service: name };
  const security = createSecurity({
    policy,
    store,
    // The same secret in every API that shares the store.
    secret: "replace-me-with-32-random-characters",
    logger: () => {},
  });
  await security.ready();
  const trustProxy = "loopback";
  const fetch = withSecurity(security, handler, { trustProxy });
  const server = Bun.serve({ port: 0, fetch });
  async function stop() {
    await server.stop();
    security.close();
    await security.flush();
    await store.close();
  }
  return { security, url: server.url, stop };
}
