import { requestFacts } from "@kingsleyweb/bun-security";
import { security } from "./security";

// One visitor opens the home page six times.
const request = new Request("http://localhost/");
const facts = requestFacts(request, { peer: "198.51.100.7" });
for (let visit = 1; visit <= 6; visit++) {
  const { action, hits } = await security.evaluate(facts);
  const note = hits.map((hit) => ` (${hit.rule})`).join("");
  console.log(`Visit ${visit}: ${action}${note}`);
}

// Why the next one is decided as it is.
const { steps } = await security.explain(facts);
for (const step of steps) {
  console.log(`${step.check}: ${step.outcome}`);
}
