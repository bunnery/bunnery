import type { Job } from "@bunnery/jobs";
import type { Report } from "./payment.schema";
import { DefineJob } from "@bunnery/nest/jobs";
import { Injectable } from "@nestjs/common";
import { HeardService } from "./heard.service";
import { ReportSchema } from "./payment.schema";

@Injectable()
export class ReportJobs {
  constructor(private readonly heard: HeardService) {}

  /** A job of the registry: its data checked by the schema, its answer a string. */
  @DefineJob<string>("report", { schema: { data: ReportSchema } })
  report(job: Job<Report>): string {
    const done = `Report for ${job.data.month} is ready`;
    this.heard.heard.push(done);
    return done;
  }
}
