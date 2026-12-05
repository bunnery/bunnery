import { createSecurity, requestFacts } from "@kingsleyweb/bun-security";

const security = createSecurity({
  policy: {
    mode: "dryRun",
    lists: [{ ip: "203.0.113.0/24", action: "block" }],
  },
});

// What the guard reads from a request from 203.0.113.5.
const facts = requestFacts(new Request("http://localhost/"), {
  peer: "203.0.113.5",
});

const decision = await security.evaluate(facts);
console.log(`Action: ${decision.action}`);
for (const hit of decision.hits) {
  console.log(`${hit.rule} would have: ${hit.wouldHaveBeen}`);
}

const { steps } = await security.explain(facts);
for (const step of steps) {
  console.log(`${step.check}: ${step.outcome}`);
}
