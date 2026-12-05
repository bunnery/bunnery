import { createSecurity } from "@kingsleyweb/bun-security";
import { withSecurity } from "@kingsleyweb/bun-security/serve";

// Your own list of keys. A real app keeps it in a database.
const keys: Record<string, { id: string; plan: string }> = {
  sk_free_abc: { id: "key_1", plan: "free" },
};

const security = createSecurity({
  policy: {
    apiKeys: {
      manyAddresses: { limit: 20, window: "1h", action: "ban" },
    },
  },
  identify: (request) => {
    const key = keys[request.headers.get("x-api-key") ?? ""];
    return { apiKey: key?.id, apiKeyPlan: key?.plan };
  },
  onKeyCompromised: ({ apiKey, reason }) => {
    // Revoke the key in your database, and email its owner.
    console.log(`Key ${apiKey} looks leaked: ${reason}`);
  },
});

const server = Bun.serve({
  port: 3000,
  fetch: withSecurity(security, () => new Response("Data\n"), {
    trustProxy: "loopback",
  }),
});

console.log(`Listening on ${server.url}`);
