import process from "node:process";
import { JobData, Process, Processor } from "@bunnery/nest/jobs";

@Processor("emails")
export class EmailsProcessor {
  @Process("welcome")
  async welcome(@JobData("to") to: string) {
    await Bun.sleep(100); // as if it sent an email
    return { to, pid: process.pid };
  }
}
