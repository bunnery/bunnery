import type { RemoteJob } from "@bunnery/jobs/remote";
import { RemoteHandler } from "@bunnery/nest/jobs";
import { Injectable } from "@nestjs/common";

@Injectable()
export class MediaHandlers {
  @RemoteHandler("resize")
  async resize(job: RemoteJob<{ width: number }>) {
    return { width: job.data.width, bytes: job.data.width * 480 };
  }
}
