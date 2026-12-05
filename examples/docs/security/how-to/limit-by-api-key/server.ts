import { createSecurity } from "@kingsleyweb/bun-security";
import { withSecurity } from "@kingsleyweb/bun-security/serve";

// Your keys, and the id of each.
// A real app keeps them in a database.
const keys = new Map([
  ["sk_live_abc", "key_1"],
  ["sk_live_xyz", "key_2"],
]);

// The id of the key a request sends, as
// "Authorization: Bearer <key>".
function keyId(request: Request) {
  const header = request.headers.get("authorization") ?? "";
  return keys.get(header.replace(/^Bearer /, ""));
}

const security = createSecurity({
  policy: {
    limits: [
      {
        id: "per-key",
        limit: 3,
        window: "1m",
        key: "apiKey",
      },
    ],
  },
  identify: (request) => ({ apiKey: keyId(request) }),
});

function api(request: Request) {
  if (!keyId(request)) {
    return new Response("Unknown key\n", { status: 401 });
  }
  return new Response("Data\n");
}

const server = Bun.serve({
  port: 3000,
  fetch: withSecurity(security, api, {
    trustProxy: "loopback",
  }),
});

console.log(`Listening on ${server.url}`);
