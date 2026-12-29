import { z } from "zod";

const api = "http://localhost:3000/admin/jobs-api";
const Queue = z.object({ counts: z.record(z.string(), z.number()) });
const Workers = z.object({
  items: z.array(z.object({ key: z.string().nullable(), state: z.string() })),
});

const emails = Queue.parse(await (await fetch(`${api}/queues/emails`)).json());
for (const [state, count] of Object.entries(emails.counts)) {
  console.log(`emails ${state}: ${count}`);
}

const workers = Workers.parse(await (await fetch(`${api}/workers`)).json());
const keys = workers.items.map((worker) => `${worker.key} (${worker.state})`);
console.log(`Workers: ${keys.sort().join(", ")}`);
