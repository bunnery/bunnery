import { createSecurity } from "@bunnery/security";
import { withSecurity } from "@bunnery/security/serve";

const security = createSecurity({
  policy: {
    // Small numbers, to see them work.
    concurrency: { perIp: 2, total: 3 },
  },
});

// A slow page: each request holds its slot for 300 ms.
async function report() {
  await Bun.sleep(300);
  return new Response("Your report\n");
}

// The proxy in front of the server is on this machine.
const proxy = { trustProxy: "loopback" } as const;

const server = Bun.serve({
  port: 3000,
  // The visitor's address comes from the proxy in front.
  fetch: withSecurity(security, report, proxy),
});

console.log(`Listening on ${server.url}`);
