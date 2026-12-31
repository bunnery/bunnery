import "reflect-metadata";
import { BunJobs } from "@bunnery/jobs";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";

const adapter = new BunHttpAdapter();
const app = await NestFactory.create(AppModule, adapter, {
  logger: ["error", "warn"],
});
// On SIGTERM the gateway drains before the server stops.
app.enableShutdownHooks();
await app.listen(3000);
console.log("Listening on http://localhost:3000/jobs-gateway");

const reports = app.get(BunJobs).queue("reports");
const job = await reports.add("render", { month: "2026-12" });
for (;;) {
  const now = await reports.getJob(job.id);
  if (now?.state === "completed") {
    console.log("Report done:", JSON.stringify(now.returnValue));
    break;
  }
  await Bun.sleep(100);
}
