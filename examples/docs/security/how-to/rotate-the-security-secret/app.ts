import { createCache } from "@bunnery/cache";
import type { CacheDriver } from "@bunnery/cache";
import { createSecurity } from "@bunnery/security";
import type { SecurityPolicy } from "@bunnery/security";
import { withSecurity } from "@bunnery/security/serve";
import { cacheStore } from "@bunnery/security/stores";

// Two wrong passwords for one username ban it for an hour.
const policy: SecurityPolicy = {
  internal: false,
  countedRules: [
    {
      id: "username-failures",
      event: "auth.failure",
      threshold: 2,
      window: "15m",
      key: "username",
      duration: "1h",
    },
  ],
};

// The username the form names, keyed with the secret.
async function identify(request: Request) {
  const form = await request.clone().formData();
  const username = form.get("username");
  return typeof username === "string" ? { username } : undefined;
}

async function login(request: Request) {
  const form = await request.formData();
  const right = form.get("password") === "correct horse";
  const status = right ? 200 : 401;
  return new Response(right ? "Welcome" : "No", { status });
}

const profile = () => "login";

// One deploy of the app: its secret, over the shared store.
export async function startApp(secret: string | string[], driver: CacheDriver) {
  const cache = createCache({ driver });
  const security = createSecurity({
    policy,
    secret,
    store: cacheStore(cache),
    identify,
    rekeyOnMatch: true,
    // Quiet logs; each warning's kind, printed.
    logger: () => {},
    onWarning: (w) => console.log(`  warning: ${w.kind}`),
  });
  await security.ready();
  const fetch = withSecurity(security, login, { profile });
  const server = Bun.serve({ port: 0, fetch });
  // As a deploy ends: the store keeps what it wrote.
  async function stop() {
    await security.flush();
    await server.stop();
    security.close();
  }
  return { security, url: server.url, stop };
}
