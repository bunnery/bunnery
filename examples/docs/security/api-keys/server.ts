import { createSecurity } from "@kingsleyweb/bun-security";
import { withSecurity } from "@kingsleyweb/bun-security/serve";

// Your own list of keys. A real app keeps it in a database.
const keys: Record<string, { id: string; plan: string }> = {
  sk_free_abc: { id: "key_1", plan: "free" },
  sk_pro_xyz: { id: "key_2", plan: "pro" },
};

const security = createSecurity({
  policy: {
    internal: false,
    limits: [
      {
        id: "free",
        limit: 2,
        window: "1m",
        key: "apiKey",
        apiKeyPlan: "free",
      },
      {
        id: "pro",
        limit: 100,
        window: "1m",
        key: "apiKey",
        apiKeyPlan: "pro",
      },
    ],
  },
  identify: (request) => {
    const key = keys[request.headers.get("x-api-key") ?? ""];
    return { apiKey: key?.id, apiKeyPlan: key?.plan };
  },
});

const server = Bun.serve({
  port: 3000,
  fetch: withSecurity(security, () => new Response("Data\n")),
});

console.log(`Listening on ${server.url}`);
