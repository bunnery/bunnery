import { BunQueue, BunQueueWorker } from "@bunnery/jobs";

const options = {
  namespace: "my-app",
  driver: { type: "sql" as const, url: "sqlite://jobs.db" },
};
const url = "http://127.0.0.1:3000/healthz/emails";

async function probe(when: string) {
  const answer = await fetch(url);
  console.log(`${when}: ${answer.status} ${await answer.text()}`);
}

// Three emails, and no worker running yet.
const emails = new BunQueue<{ to: string }>("emails", options);
for (const name of ["ada", "lin", "sam"]) {
  await emails.add("welcome", { to: `${name}@example.com` });
}
await probe("No worker");

// A worker starts and sends them.
const worker = new BunQueueWorker("emails", async () => {}, options);
const sent = Promise.withResolvers<void>();
let done = 0;
worker.on("completed", () => {
  if (++done === 3) sent.resolve();
});
void worker.run();
await sent.promise;
// Its first heartbeat is written just after it starts.
while ((await emails.listWorkers()).length === 0) await Bun.sleep(50);
await probe("Worker running");

await worker.close();
await emails.close();
