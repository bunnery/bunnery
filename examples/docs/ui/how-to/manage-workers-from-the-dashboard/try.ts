import { z } from "zod";

const api = "http://localhost:3000/admin/jobs-api";
const json = { "content-type": "application/json" };
const Workers = z.object({
  items: z.array(
    z.object({
      id: z.string(),
      key: z.string(),
      service: z.string(),
      state: z.string(),
      concurrency: z.number(),
    }),
  ),
});

async function workers() {
  const answer = await fetch(`${api}/workers`);
  return Workers.parse(await answer.json()).items;
}
async function show(when: string) {
  const rows = (await workers()).map(
    (w) => `${w.key} ${w.state}, ${w.concurrency} at once`,
  );
  console.log(`${when}: ${rows.sort().join("; ")}`);
}

await show("Now");
const [emails] = (await workers()).filter((w) => w.key === "api.emails.send");
if (emails === undefined) throw new Error("no emails worker");

// Pause: one running worker, by its id, as the row's Pause does.
// ?wait= answers once the worker has applied it.
const worker = `${api}/queues/emails/workers/${encodeURIComponent(emails.id)}`;
await fetch(`${worker}/pause?wait=5000`, {
  method: "POST",
  headers: json,
  body: "{}",
});
await show("Paused");
await fetch(`${worker}/resume?wait=5000`, {
  method: "POST",
  headers: json,
  body: "{}",
});

// Settings…: every worker with this key, now and after a restart.
const settings = `${api}/queues/emails/worker-configs/api.emails.send`;
await fetch(settings, {
  method: "PUT",
  headers: json,
  body: JSON.stringify({ concurrency: 8 }),
});
// A worker applies it at its next control poll, within seconds.
const applied = async () =>
  (await workers()).some((w) => w.key === emails.key && w.concurrency === 8);
while (!(await applied())) await Bun.sleep(100);
await show("Resumed, set to 8");
