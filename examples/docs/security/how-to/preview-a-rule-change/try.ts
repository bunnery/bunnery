import { z } from "zod";

const api = "http://127.0.0.1:4000/security-api";
const headers = {
  Authorization: "Bearer ada-token",
  "Content-Type": "application/json",
  "X-Bun-Security-Csrf": "1",
};

async function call(method: string, path: string, body?: object) {
  const init = { method, headers, body: JSON.stringify(body) };
  const response = await fetch(api + path, init);
  if (!response.ok) throw new Error(await response.text());
  const json: unknown = await response.json();
  return json;
}

// 1. The shop, with the policy it runs today.
const scope = "service:shop";
const today = {
  limits: [{ id: "per-ip", limit: 600, window: "1m" }],
};
await call("POST", "/services", { id: "shop", name: "Shop" });
await call("PUT", `/policies/${scope}/draft`, {
  policy: today,
  revision: null,
});
await call("POST", `/policies/${scope}/publish`, {
  expectedHead: null,
  confirm: scope,
});

// 2. Some traffic: three shoppers, and three visits from
// a network you are thinking of blocking.
const visitors = [
  "198.51.100.4",
  "198.51.100.5",
  "198.51.100.6",
  "203.0.113.9",
  "203.0.113.10",
  "203.0.113.11",
];
for (const ip of visitors) {
  const response = await fetch("http://127.0.0.1:3000/", {
    headers: { "X-Forwarded-For": ip },
  });
  await response.body?.cancel();
}
// The shop passes its events on once a second.
await Bun.sleep(1500);

// 3. A draft that blocks that network. Nothing enforces a
// draft: the shop still runs today's policy.
const block = { id: "suspects", ip: "203.0.113.0/24" };
await call("PUT", `/policies/${scope}/draft`, {
  policy: { ...today, lists: [{ ...block, action: "block" }] },
  revision: null,
});

// 4. A request you describe, through the draft.
const Tested = z.object({
  decision: z.object({
    action: z.string(),
    hits: z.array(z.object({ rule: z.string() })),
  }),
});
for (const peer of ["203.0.113.9", "198.51.100.4"]) {
  const { decision } = Tested.parse(
    await call("POST", "/rules/test", {
      service: "shop",
      draft: scope,
      method: "GET",
      path: "/",
      peer,
    }),
  );
  const rules = decision.hits.map((hit) => hit.rule).join(", ");
  const why = rules ? ` (${rules})` : "";
  console.log(`From ${peer}: ${decision.action}${why}`);
}

// 5. What the draft changes in each service's policy.
const Effect = z.object({
  services: z.array(
    z.object({
      service: z.string(),
      changes: z.array(z.object({ path: z.string() })),
    }),
  ),
});
const effect = Effect.parse(
  await call("GET", `/policies/${scope}/draft/effect`),
);
for (const { service, changes } of effect.services) {
  const paths = changes.map((change) => change.path);
  console.log(`Changes for ${service}: ${paths.join(", ")}`);
}

// 6. The last day of stored traffic, through the draft.
const Impact = z.object({
  events: z.object({ read: z.number() }),
  transitions: z.array(
    z.object({ from: z.string(), to: z.string(), count: z.number() }),
  ),
  rules: z.array(z.object({ rule: z.string(), newlyHit: z.number() })),
});
const impact = Impact.parse(
  await call("POST", `/policies/${scope}/impact`, {}),
);
console.log(`Replayed ${impact.events.read} events:`);
for (const { from, to, count } of impact.transitions) {
  console.log(`  ${from} → ${to}: ${count}`);
}
for (const { rule, newlyHit } of impact.rules) {
  console.log(`  ${rule}: ${newlyHit} newly hit`);
}
