import { createSecurity } from "@kingsleyweb/bun-security";
import { withSecurity } from "@kingsleyweb/bun-security/serve";

// The addresses your provider sends its webhooks from.
const senders = ["198.51.100.0/24"];
// The secret your provider gave you, to sign each webhook.
const secret = "replace-me-with-your-webhook-secret";

const security = createSecurity({
  policy: {
    requestRules: {
      rules: [
        {
          id: "webhook-senders",
          when: {
            all: [
              { path: { prefix: "/webhooks" } },
              { not: { client: { cidr: senders } } },
            ],
          },
        },
      ],
    },
    limits: [
      {
        id: "webhooks",
        limit: 100,
        window: "1m",
        routes: ["POST /webhooks/*"],
      },
    ],
  },
});

async function webhook(request: Request) {
  const body = await request.text();
  const signature = new Bun.CryptoHasher("sha256", secret)
    .update(body)
    .digest("hex");
  if (request.headers.get("x-signature") !== signature) {
    return new Response("Bad signature\n", { status: 401 });
  }
  return new Response("Received\n");
}

const server = Bun.serve({
  port: 3000,
  fetch: withSecurity(security, webhook, {
    trustProxy: "loopback",
  }),
});

console.log(`Listening on ${server.url}`);
