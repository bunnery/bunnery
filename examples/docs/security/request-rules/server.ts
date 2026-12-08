import { createSecurity } from "@bunnery/security";
import { withSecurity } from "@bunnery/security/serve";

const security = createSecurity({
  policy: {
    requestRules: {
      rules: [
        {
          id: "secret-files",
          when: { path: { glob: "/**/.env*" } },
          action: "block",
        },
        {
          id: "attack-tools",
          when: {
            header: "user-agent",
            contains: "sqlmap",
            ignoreCase: true,
          },
          action: "block",
        },
      ],
    },
  },
});

const server = Bun.serve({
  port: 3000,
  fetch: withSecurity(security, () => new Response("Hi!\n")),
});

console.log(`Listening on ${server.url}`);
