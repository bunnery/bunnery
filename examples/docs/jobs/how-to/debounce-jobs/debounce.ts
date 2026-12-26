import { BunQueue, BunQueueWorker, MemoryDriver } from "@bunnery/jobs";

const options = {
  namespace: "my-app",
  driver: new MemoryDriver(),
};
const search = new BunQueue<{ text: string }>("search", options);
search.on("debounced", (job) => {
  console.log(`Replaced: now "${job.data.text}"`);
});

// Someone saves a document four times in a row.
const started = Date.now();
for (const text of ["H", "Hel", "Hello", "Hello, world"]) {
  await search.add(
    "reindex",
    { text },
    // In an app, 30 seconds. One second here.
    { debounce: { id: "doc-7", ttl: "1 second" } },
  );
  await Bun.sleep(100); // the next save
}

const worker = new BunQueueWorker<{ text: string }>(
  "search",
  async (job) => {
    const waited = Date.now() - started >= 1300;
    console.log(`Indexed "${job.data.text}"`);
    console.log(`Waited for the last save: ${waited}`);
  },
  { ...options, pollInterval: 50 },
);
worker.on("completed", () => void worker.close());
await worker.run();

console.log(`Jobs run: ${await search.count("completed")}`);
await search.close();
await options.driver.close();
