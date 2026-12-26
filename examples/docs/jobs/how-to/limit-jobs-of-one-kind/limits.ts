import { BunQueue, BunQueueWorker } from "@bunnery/jobs";

const options = {
  namespace: "my-app",
  driver: { type: "sql", url: "sqlite://jobs.db" },
} as const;
const media = new BunQueue<{ file: string }>("media", options);

// At most three encodes at once, on every worker there is.
await media.setLimits({ names: { encode: { concurrency: 3 } } });

for (let n = 1; n <= 9; n++) {
  await media.add("encode", { file: `video-${n}.mov` });
}
for (let n = 1; n <= 6; n++) {
  await media.add("thumbnail", { file: `photo-${n}.jpg` });
}

let encoding = 0;
let mostEncoding = 0;
let thumbnails = 0;
let done = 0;
const allDone = Promise.withResolvers<void>();

// Two workers stand in for two servers, five slots each.
const workers = [1, 2].map(
  () =>
    new BunQueueWorker<{ file: string }>(
      "media",
      async (job) => {
        if (job.name === "encode") {
          encoding++;
          mostEncoding = Math.max(mostEncoding, encoding);
          await Bun.sleep(300); // pretend to encode
          encoding--;
        } else {
          await Bun.sleep(20); // pretend to resize
          if (encoding > 0) thumbnails++;
        }
        if (++done === 15) allDone.resolve();
      },
      { ...options, concurrency: 5, pollInterval: 50 },
    ),
);
for (const worker of workers) void worker.run();

await allDone.promise;
console.log(`Most encodes at once: ${mostEncoding}`);
console.log(`Thumbnails made meanwhile: ${thumbnails}`);

await Promise.all(workers.map((worker) => worker.close()));
await media.close();
