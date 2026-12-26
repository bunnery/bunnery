import { createSecurity, requestFacts } from "@bunnery/security";
import { policy } from "./policy";

const security = createSecurity({ policy });

// bun why.ts <address> <path> [user-agent]
const args = Bun.argv.slice(2);
const [ip = "192.0.2.1", path = "/", ua = "curl/8"] = args;

const request = new Request(`http://localhost${path}`, {
  headers: { "User-Agent": ua },
});
const facts = requestFacts(request, { peer: ip });
const { decision, steps } = await security.explain(facts);

const { action, status = 200 } = decision;
console.log(`${action} ${status}`);
for (const step of steps) console.log(`  ${step.outcome}`);
