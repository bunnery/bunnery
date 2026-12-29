import { createCache, sqliteDriver } from "@bunnery/cache";
import { createSecurity, requestFacts } from "@bunnery/security";
import { cacheStore } from "@bunnery/security/stores";

// One store for three services. Yours would be Redis or
// Postgres, shared by servers on several machines.
const driver = sqliteDriver({ path: "security.sqlite" });
const store = cacheStore(createCache({ driver }));

// A service's engine, sharing its bans or keeping them.
async function service(name: string, scope: "shared" | "service") {
  const security = createSecurity({
    store,
    secret: "replace-me-with-32-random-characters",
    policy: { service: name, state: { scope } },
  });
  await security.ready();
  return security;
}

const shop = await service("shop", "shared");
const blog = await service("blog", "shared");
const admin = await service("admin", "service");

// Each service bans one address.
shop.ban({ ip: "203.0.113.7", duration: "1h", reason: "scan" });
admin.ban({ ip: "198.51.100.9", duration: "1h", reason: "scan" });
await Promise.all([shop.flush(), admin.flush()]);

// Another process of each, started now, reads the store.
const engines = {
  shop: await service("shop", "shared"),
  blog: await service("blog", "shared"),
  admin: await service("admin", "service"),
};
for (const address of ["203.0.113.7", "198.51.100.9"]) {
  const request = new Request("http://localhost/");
  const facts = requestFacts(request, { peer: address });
  const answers = [];
  for (const [name, engine] of Object.entries(engines)) {
    const { action } = await engine.evaluate(facts);
    answers.push(`${name} ${action}`);
  }
  console.log(`${address}: ${answers.join(", ")}`);
}

for (const engine of [shop, blog, admin, ...Object.values(engines)])
  engine.close();
