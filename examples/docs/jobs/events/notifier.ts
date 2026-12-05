import { BunJobs } from "@kingsleyweb/bun-jobs";

const jobs = new BunJobs({
  namespace: "my-app",
  publishEvents: true, // announce what happens
});

interface Email {
  to: string;
}
jobs.define<Email, string>("welcome", async (job) => {
  await Bun.sleep(100); // pretend to send it
  return `sent to ${job.data.to}`;
});

const notifier = await jobs.notifier({ queues: ["jobs"] });
notifier.on("event", (event) => {
  if (event.kind !== "queue") return;
  if (event.type === "completed") {
    const result = String(event.payload.returnValue);
    console.log(`completed: ${result}`);
    void jobs.close();
  } else {
    console.log(event.type);
  }
});

await jobs.start();
await jobs.now("welcome", { to: "ada@example.com" });
