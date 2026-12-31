import { z } from "zod";

const api = "http://127.0.0.1:4000/security-api";
const headers = {
  Authorization: "Bearer ada-token",
  "Content-Type": "application/json",
  "X-Bun-Security-Csrf": "1",
};

function call(method: string, path: string, body?: object) {
  const init = { method, headers, body: JSON.stringify(body) };
  return fetch(api + path, init);
}

// Saves `policy` as a scope's draft and publishes it.
const Problem = z.object({ detail: z.string() });
async function publish(scope: string, policy: object) {
  const path = `/policies/${scope}`;
  const draft = { policy, revision: null };
  const saved = await call("PUT", `${path}/draft`, draft);
  const answer = saved.ok
    ? await call("POST", `${path}/publish`, {
        expectedHead: null,
        confirm: scope,
      })
    : saved;
  const why = answer.ok
    ? "published"
    : Problem.parse(await answer.json()).detail;
  console.log(`${scope}: ${answer.status} ${why}`);
}

// 1. A group, and two services in it.
const group = { id: "storefront", name: "Storefront" };
await call("POST", "/groups", group);
for (const id of ["shop", "blog"]) {
  const groups = [group.id];
  await call("POST", "/services", { id, name: id, groups });
}

// 2. A limit for every service, locked: no scope below
// may change it.
await publish("global", {
  limits: [{ id: "per-ip", limit: 600, window: "1m", locked: true }],
});

// 3. A limit for the group's services.
const search = { limit: 30, window: "1m", routes: ["GET /search"] };
await publish("group:storefront", {
  limits: [{ id: "search", ...search }],
});

// 4. The blog turns the group's limit off for itself.
await publish("service:blog", {
  limits: [{ id: "search", mode: "off" }],
});

// 5. The shop tries to raise the locked one.
await publish("service:shop", {
  limits: [{ id: "per-ip", limit: 6000, window: "1m" }],
});

// 6. Each service's policy, and where each limit came from.
const Effective = z.object({
  policy: z.object({
    limits: z.array(
      z.object({
        id: z.string(),
        limit: z.number(),
        window: z.string(),
        mode: z.string().optional(),
      }),
    ),
  }),
  origins: z.record(z.string(), z.string()),
  locked: z.record(z.string(), z.string()),
});
for (const id of ["shop", "blog"]) {
  const answer = await call("GET", `/services/${id}/effective`);
  const read = Effective.parse(await answer.json());
  console.log(`${id}:`);
  for (const limit of read.policy.limits) {
    const path = `limits[id=${limit.id}]`;
    const rate = `${limit.limit} a ${limit.window}`;
    const what = limit.mode === "off" ? "off" : rate;
    const lock = read.locked[path] ? " (locked)" : "";
    const from = `from ${read.origins[path]}${lock}`;
    console.log(`  ${limit.id}: ${what}, ${from}`);
  }
}
