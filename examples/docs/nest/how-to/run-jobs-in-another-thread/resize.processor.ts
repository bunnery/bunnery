import "reflect-metadata";
import type { Resized, ResizeJob } from "./photos.interface";
import { defineProcessor } from "@bunnery/jobs";
import { createProcessorContext } from "@bunnery/nest/jobs";
import { ResizeModule } from "./resize.module";
import { ResizeService } from "./resize.service";

export default defineProcessor<ResizeJob, Resized>(async (job) => {
  const app = await createProcessorContext(ResizeModule);
  const files = app.get(ResizeService).resize(job.data.photo);
  const ranIn = Bun.env.BUN_JOBS_MODE ?? "in-process";
  return { photo: job.data.photo, files, ranIn };
});
