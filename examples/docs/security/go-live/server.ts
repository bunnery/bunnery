import { createSecurity } from "@bunnery/security";
import { hardenServe, withSecurity } from "@bunnery/security/serve";
import { policyFile } from "@bunnery/security/store";

// Made with: openssl rand -base64 48
const secret = Bun.env.SECURITY_SECRET;
if (!secret) throw new Error("Set SECURITY_SECRET");

const security = createSecurity({
  policy: {
    store: policyFile("./security.json"),
    lastKnownGood: "/var/lib/my-app/security.last-good.json",
  },
  secret,
});
await security.ready();

const app = () => new Response("Hello!\n");

const server = Bun.serve(
  hardenServe({
    port: Number(Bun.env.PORT ?? 3000),
    fetch: withSecurity(security, app, {
      // The addresses of the proxies in front of this server.
      trustProxy: ["10.0.0.0/8"],
    }),
  }),
);

console.log(`Listening on ${server.url}`);
