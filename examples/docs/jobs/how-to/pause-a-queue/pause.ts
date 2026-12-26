import { BunQueue, BunQueueWorker, MemoryDriver } from "@bunnery/jobs";

const options = {
  namespace: "my-app",
  driver: new MemoryDriver(),
};
const sms = new BunQueue<{ to: string }>("sms", options);
for (const to of ["ada", "grace", "alan", "edsger"]) {
  await sms.add("send", { to });
}

const worker = new BunQueueWorker<{ to: string }>(
  "sms",
  async (job) => {
    await Bun.sleep(200); // pretend to call the provider
    console.log(`Sent to ${job.data.to}`);
  },
  options,
);

// The SMS provider is down: stop every worker taking jobs.
async function providerDown() {
  await sms.pause();
  console.log(`Paused: ${await sms.isPaused()}`);
}
worker.once("active", () => void providerDown());
void worker.run();

await Bun.sleep(2000);
console.log(`Still waiting: ${await sms.count("waiting")}`);

// The provider is back.
await sms.resume();
await new Promise<void>((done) => {
  worker.once("drained", () => done());
});
console.log(`Still waiting: ${await sms.count("waiting")}`);

await worker.close();
await sms.close();
await options.driver.close();
