import { createSecurity } from "@bunnery/security";
import {
  ipIntel,
  TOR_BULK_EXIT_LIST_URL,
  torExitFeed,
} from "@bunnery/security/intel";
import { withSecurity } from "@bunnery/security/serve";

const url = Bun.env.TOR_LIST_URL ?? TOR_BULK_EXIT_LIST_URL;

const intel = await ipIntel({
  feeds: [torExitFeed({ url })],
  // The last good copy, read back when the server starts.
  dir: "./ranges",
});
const [tor] = await intel.refresh();
console.log(`Tor exits loaded: ${tor?.entries}`);
intel.start(); // refreshes on the feed's schedule

const fromTor = { class: { equals: "tor" } };

const security = createSecurity({
  intel,
  policy: {
    requestRules: {
      rules: [
        {
          id: "no-tor-logins",
          when: {
            all: [fromTor, { path: { prefix: "/login" } }],
          },
          action: "block",
        },
      ],
    },
  },
});

const app = () => new Response("Hello!\n");

const server = Bun.serve({
  port: 3000,
  fetch: withSecurity(security, app, { trustProxy: "loopback" }),
});

console.log(`Listening on ${server.url}`);
