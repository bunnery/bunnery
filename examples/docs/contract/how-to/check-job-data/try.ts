import { describeContract, getContract } from "@bunnery/contract";
import { BunJobs, JobDataValidationError } from "@bunnery/jobs";
import { receipt } from "./contract";

const jobs = new BunJobs({ namespace: "shop" });

// A pretend mail service: it answers "" when it fails.
async function send(to: string) {
  await Bun.sleep(10);
  return to.startsWith("bounce") ? "" : `msg-${to}`;
}

jobs.define(
  "sendReceipt",
  async (job) => ({ messageId: await send(job.data.to) }),
  {
    schema: receipt,
    resultValidation: "error",
    attempts: 1,
  },
);

// 1. Bad data is refused before it is stored.
try {
  await jobs.now("sendReceipt", { to: "ada", total: -5 });
} catch (error) {
  if (error instanceof JobDataValidationError) {
    const paths = error.issues.map((issue) => issue.path);
    console.log("not added:", paths.join(", "));
  }
}

// 2. Good data runs; 3. a bad result fails the job.
await jobs.start();
const queue = jobs.queue("jobs");
const good = await jobs.now("sendReceipt", {
  to: "ada@example.com",
  total: 12.5,
});
const bounced = await jobs.now("sendReceipt", {
  to: "bounce@example.com",
  total: 3,
});

async function settled(id: string) {
  for (;;) {
    const job = await queue.getJob(id);
    if (job?.state === "completed") return job;
    if (job?.state === "dead") return job;
    await Bun.sleep(20);
  }
}
const done = await settled(good.id);
console.log(done.state, JSON.stringify(done.returnValue));
const failed = await settled(bounced.id);
console.log(failed.state, failed.failedReason?.message);

// The definition carries the same rules as a contract.
const [definition] = jobs.definitions();
const contract = definition && getContract(definition);
if (contract) {
  for (const row of describeContract(contract).entries) {
    console.log("contract:", row.side, row.part);
  }
}

await jobs.close();
