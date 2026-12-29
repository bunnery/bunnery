import type { JobCursorKey } from "@bunnery/jobs";
import { BunJobs } from "@bunnery/jobs";

const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "memory" },
});
const tasks = jobs.queue<{ order: string }>("tasks");

// Twelve jobs under three names, with ids a person knows.
const names = ["sendEmail", "resizeImage", "buildReport"];
await tasks.addBulk(
  Array.from({ length: 12 }, (_, i) => ({
    name: names[i % 3],
    data: { order: `ord-${i + 1}` },
    opts: { jobId: `INV-${String(i + 1).padStart(3, "0")}` },
  })),
);
const ids = (list: { id: string }[]) => list.map((job) => job.id).join(" ");

// One name, or several: an exact match.
const emails = await tasks.list("waiting", { name: "sendEmail" });
console.log(`sendEmail: ${ids(emails)}`);

// A piece of the id or the name, in any case.
const found = await tasks.list("waiting", { search: "inv-01" });
console.log(`"inv-01": ${ids(found)}`);

// One page of a table, and how many matched in all.
const page = await tasks.page("waiting", {
  name: ["sendEmail", "resizeImage"],
  offset: 4,
  limit: 4,
});
console.log(`page 2: ${ids(page.jobs)}, of ${page.total}`);

// Every job to the end, five at a time, missing none.
let after: JobCursorKey | undefined;
let walked = 0;
do {
  const next = await tasks.walk("waiting", { limit: 5, after });
  walked += next.jobs.length;
  after = next.next ?? undefined;
} while (after);
console.log(`walked: ${walked}`);

// Several ids in one call: null for one that does not exist.
const picked = await tasks.getJobs(["INV-005", "INV-099"]);
const orders = picked.map((job) => job?.data.order ?? "none");
console.log(`by id: ${orders.join(", ")}`);
await jobs.close();
