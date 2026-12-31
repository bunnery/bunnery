import { createHash } from "node:crypto";
import { createSecurity } from "@bunnery/security";
import { withSecurity } from "@bunnery/security/serve";

// The reports service's token. In your app, a long random
// value in the reports service's environment.
export const token = "replace-me-with-a-long-random-token";
const sha256 = (text: string) =>
  createHash("sha256").update(text).digest("hex");

const hash = sha256(token);

export const security = createSecurity({
  policy: {
    // Three requests a minute for each address.
    limits: [{ id: "per-ip", limit: 3, window: "1m" }],
    serviceIdentity: {
      services: [
        // Only the token's SHA-256 is in the policy.
        { id: "reports", verifier: `sha256:${hash}` },
      ],
    },
  },
  logger: () => {},
});

const app = () => new Response("Here are the numbers\n");

// The proxy in front of the server is on this machine.
const proxy = { trustProxy: "loopback" } as const;

export const server = Bun.serve({
  port: 3000,
  fetch: withSecurity(security, app, proxy),
});

console.log(`Listening on ${server.url}`);
