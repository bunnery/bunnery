import type { Job } from "@bunnery/jobs";
import { Process, Processor } from "@bunnery/nest/jobs";

@Processor("emails")
export class EmailsService {
  @Process("welcome")
  async welcome(_job: Job<{ to: string }>) {
    await Bun.sleep(200); // a real email takes a while
  }
}
