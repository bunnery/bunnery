import { BunQueueWorker } from "@bunnery/jobs";
import { options, videos } from "./queue";

await videos.add("convert", { file: "holiday.mov" }, { jobId: "video-1" });

const steps = ["read", "convert", "upload", "clean up"];
const worker = new BunQueueWorker<{ file: string }>(
  "videos",
  async (job, ctx) => {
    for (const [index, step] of steps.entries()) {
      await Bun.sleep(100); // pretend to do the step
      await ctx.log(`${step}: done`);
      const percent = ((index + 1) / steps.length) * 100;
      await job.updateProgress({ percent, step });
    }
  },
  options,
);

worker.on("progress", (job, value) => {
  console.log(`${job.id}: ${JSON.stringify(value)}`);
});
worker.on("completed", () => void worker.close());

await worker.run();
await videos.close();
