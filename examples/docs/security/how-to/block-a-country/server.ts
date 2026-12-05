import { createSecurity } from "@kingsleyweb/bun-security";
import { ipIntel } from "@kingsleyweb/bun-security/intel";
import { withSecurity } from "@kingsleyweb/bun-security/serve";

// Which country each address is in.
const databases = ["country.mmdb"];
const intel = await ipIntel({ databases });

const security = createSecurity({
  policy: {
    lists: [{ country: "US", action: "block" }],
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
