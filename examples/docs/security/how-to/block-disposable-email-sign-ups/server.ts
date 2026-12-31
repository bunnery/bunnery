import { createSecurity, SecurityRefusal } from "@bunnery/security";
import { requestSecurity } from "@bunnery/security/http";
import { withSecurity } from "@bunnery/security/serve";
import { z } from "zod";

const Body = z.object({ email: z.string() });

const security = createSecurity({
  policy: {
    identifiers: {
      patterns: [
        {
          id: "mailinator",
          kind: "email",
          pattern: "*@mailinator.com",
          reason: "disposable",
        },
        // Every address at any subdomain of burner.io.
        { kind: "domain", pattern: "*.burner.io" },
      ],
      // Nobody signs up with your own staff domain.
      ownDomains: ["my-company.com"],
    },
    // Three refused addresses in an hour: banned a day.
    countedRules: [
      {
        id: "disposable-signups",
        event: "pattern.hit",
        threshold: 3,
        window: "1h",
        duration: "1d",
      },
    ],
  },
});

async function app(request: Request) {
  const { email } = Body.parse(await request.json());
  const facts = requestSecurity(request)?.facts;
  try {
    await security.check(facts, "email", email);
  } catch (error) {
    if (!(error instanceof SecurityRefusal)) throw error;
    const { status, code, message } = error;
    return Response.json({ code, message }, { status });
  }
  // Create the account here.
  return new Response(`Welcome, ${email}!\n`);
}

const options = { trustProxy: "loopback" } as const;

const server = Bun.serve({
  port: 3000,
  fetch: withSecurity(security, app, options),
});

console.log(`Listening on ${server.url}`);
