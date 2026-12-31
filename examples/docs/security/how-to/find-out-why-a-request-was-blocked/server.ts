import { createSecurity } from "@bunnery/security";
import { withSecurity } from "@bunnery/security/serve";
import { policy } from "./policy";

const security = createSecurity({
  policy,
  // Every decision: print the refusals and their rules.
  onDecision: (decision, facts) => {
    if (decision.action === "allow") return;
    const rules = decision.hits.map((hit) => hit.rule);
    const request = `${facts.method} ${facts.path}`;
    console.log(`refused ${request}: ${rules.join(", ")}`);
  },
});

const app = () => new Response("OK\n");

const server = Bun.serve({
  port: 3000,
  fetch: withSecurity(security, app),
});

console.log(`Listening on ${server.url}`);
