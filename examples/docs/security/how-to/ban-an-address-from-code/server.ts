import { createSecurity } from "@kingsleyweb/bun-security";
import { requestSecurity } from "@kingsleyweb/bun-security/http";
import { withSecurity } from "@kingsleyweb/bun-security/serve";

const security = createSecurity({ policy: {} });

async function comment(request: Request) {
  const text = await request.text();
  if (text.includes("cheap-pills.example")) {
    const decision = requestSecurity(request)?.decision;
    const address = decision?.subject.address;
    if (address) {
      security.ban({
        ip: address,
        duration: "1d",
        reason: "spam",
      });
      console.log(`Banned ${address} for a day`);
    }
  }
  return new Response("Thanks!\n");
}

const server = Bun.serve({
  port: 3000,
  fetch: withSecurity(security, comment, {
    trustProxy: "loopback",
  }),
});

console.log(`Listening on ${server.url}`);
