import { jobs } from "./jobs";

const worker = await jobs.start();
let finished = 0;
const ran = Promise.withResolvers<void>();
worker.on("completed", (job, result) => {
  console.log(`${job.name}: ${JSON.stringify(result ?? null)}`);
  if (++finished === 3) ran.resolve();
});

await jobs.now("sendWelcome", { to: "ada@example.com" });
await jobs.now("makeInvoice", { order: 1001 });
await jobs.now("cleanUp"); // no data declared, none needed

await ran.promise;
await jobs.close();
