import { z } from "zod";

const api = "http://localhost:3000/admin/jobs-api";
const Permissions = z.object({
  actions: z.record(z.string(), z.boolean()),
});

async function asUser(name: string, token: string) {
  const headers = { cookie: `session=${token}` };
  // What the dashboard asks first, to know what to show.
  const map = await fetch(`${api}/meta/permissions`, { headers });
  const { actions } = Permissions.parse(await map.json());
  const may = (action: string) => (actions[action] ? "yes" : "no");
  console.log(
    `${name}: list queues ${may("queues.list")}, ` +
      `pause ${may("queues.pause")}, retry ${may("jobs.retry")}`,
  );

  // What the API answers, whatever the dashboard shows.
  const pause = await fetch(`${api}/queues/emails/pause`, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: "{}",
  });
  console.log(`${name} pauses the queue: ${pause.status}`);
}

await asUser("Grace", "grace-token");
await asUser("Ada", "ada-token");
