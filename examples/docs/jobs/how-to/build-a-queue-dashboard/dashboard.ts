import { BunJobs } from "@bunnery/jobs";

const jobs = new BunJobs({ namespace: "my-app" });

// Keep finished jobs, so the counts have something to show.
const keep = {
  defaultJobOptions: { removeOnComplete: false, removeOnFail: false },
};
const emails = jobs.queue<{ to: string }>("emails", keep);
const images = jobs.queue<{ id: string }>("images", keep);

async function sendEmail(job: { data: { to: string } }) {
  if (job.data.to.startsWith("full")) throw new Error("full");
}
const options = { id: "emails-1", concurrency: 4 };
void jobs.worker("emails", sendEmail, options).run();
void jobs.worker("images", async () => {}, { id: "images-1" }).run();

// Some work: eight emails, and one that fails both its tries.
for (const name of ["a", "b", "c", "d", "e", "f", "g", "h"]) {
  await emails.add("welcome", { to: `${name}@example.com` });
}
const twice = { attempts: 2, backoff: 0 };
await emails.add("welcome", { to: "full@example.com" }, twice);
await images.add("resize", { id: "img-1" });
async function settled() {
  const sent = await emails.count("completed");
  const dead = await emails.count("dead");
  const resized = await images.count("completed");
  return sent === 8 && dead === 1 && resized === 1;
}
while (!(await settled())) await Bun.sleep(50);
await images.pause();

// One line of a table: each cell padded to its width.
function row(cells: (string | number)[], widths: number[]) {
  return cells.map((c, i) => String(c).padEnd(widths[i] ?? 0)).join("");
}

// The dashboard: every queue, every worker, the last hour.
const queueWidths = [9, 8, 6];
console.log(row(["Queue", "Paused", "Jobs", "By state"], queueWidths));
for (const queue of await jobs.getQueueSummaries()) {
  const states = Object.entries(queue.counts)
    .filter(([, count]) => count > 0)
    .map(([state, count]) => `${state}=${count}`)
    .join(" ");
  const paused = queue.paused ? "yes" : "no";
  const cells = [queue.name, paused, queue.total, states];
  console.log(row(cells, queueWidths));
}

const workerWidths = [10, 8];
console.log(`\n${row(["Worker", "Queue", "Concurrency"], workerWidths)}`);
for (const worker of await jobs.listWorkers()) {
  const cells = [worker.id, worker.queue, worker.concurrency];
  console.log(row(cells, workerWidths));
}

const hour = await emails.getThroughput({ minutes: 60 });
const failed = `${hour.failed} failed attempts`;
console.log(`\nEmails, last hour: ${hour.completed} sent, ${failed}`);
await jobs.close();
