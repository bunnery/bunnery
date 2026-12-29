import type { Job } from "@bunnery/jobs";
import type { CanActivate, ExecutionContext } from "@nestjs/common";
import { BunJobsExecutionContext } from "@bunnery/nest/jobs";
import { Injectable } from "@nestjs/common";

/** Customers whose reports are switched off for now. */
export const paused = new Set(["globex"]);

/** Refuses the job of a paused customer. */
@Injectable()
export class PausedGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const job: Job<{ customer: string }> =
      BunJobsExecutionContext.create(context).getJob();
    return !paused.has(job.data.customer);
  }
}
