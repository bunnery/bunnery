import { createSecurity } from "@bunnery/security";
import { ipIntel } from "@bunnery/security/intel";
import { withSecurity } from "@bunnery/security/serve";

// Which network (ASN) each address belongs to.
const databases = ["asn.mmdb"];
const intel = await ipIntel({ databases });

const security = createSecurity({
  policy: {
    // AS15169 is Google's network, Google Cloud included.
    lists: [{ asn: 15169, action: "block" }],
  },
  intel,
});

const welcome = () => new Response("Welcome!\n");

const server = Bun.serve({
  port: 3000,
  fetch: withSecurity(security, welcome, {
    trustProxy: "loopback",
  }),
});

console.log(`Listening on ${server.url}`);
