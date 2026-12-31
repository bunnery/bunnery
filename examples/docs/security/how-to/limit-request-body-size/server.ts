import { createSecurity } from "@bunnery/security";
import { hardenServe, withSecurity } from "@bunnery/security/serve";

const security = createSecurity({
  policy: {
    shape: {
      // Every route: a body of at most 10 kB.
      maxBodySize: 10_000,
      routes: [
        {
          routes: ["POST /avatar"],
          maxBodySize: 100_000,
          contentTypes: ["image/png", "image/jpeg"],
        },
      ],
    },
  },
});

const app = () => new Response("Saved\n");

const server = Bun.serve(
  hardenServe({
    port: 3000,
    fetch: withSecurity(security, app),
  }),
);

console.log(`Listening on ${server.url}`);
