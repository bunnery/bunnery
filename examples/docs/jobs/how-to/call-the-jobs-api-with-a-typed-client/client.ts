import { createClient } from "@bunnery/client";
import { manifest } from "./api.gen";
import type { Routes } from "./api.gen";

const admin = createClient<Routes>({
  baseUrl: "http://localhost:3000/admin/jobs",
  manifest,
  headers: { authorization: "Bearer let-me-in" },
});

// Typed from the API's document: the path, the body and the answer.
const added = await admin.post("/queues/:queue/jobs", {
  params: { queue: "jobs" },
  body: {
    name: "send-welcome",
    data: { to: "ada@example.com" },
    opts: { jobId: "welcome-ada" },
  },
});
if (added.ok) console.log(`added ${added.data.job.id}: ${added.data.added}`);

const queue = await admin.get("/queues/:queue", { params: { queue: "jobs" } });
if (queue.ok) console.log(`waiting: ${queue.data.counts.waiting}`);

// A refusal is typed too: its code is one the route can answer.
const refused = await admin.post("/queues/:queue/jobs", {
  params: { queue: "jobs" },
  body: { name: "no-such-job", data: {} },
});
if (!refused.ok)
  console.log(`refused: ${refused.status} ${refused.error.code}`);
