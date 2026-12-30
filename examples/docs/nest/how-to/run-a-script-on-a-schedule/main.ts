import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "./app.module";
import { ReportsService } from "./reports.service";

const app = await NestFactory.createApplicationContext(AppModule, {
  logger: ["error", "warn"],
});
const reports = app.get(ReportsService);
const { runner } = reports;

// The schedule's next fire time: the top of the coming hour.
const next = runner.nextRunAt();
console.log(`next scheduled run: minute ${next?.getMinutes()} of the hour`);

/** Waits until `count` runs have ended. */
async function ended(count: number) {
  while (reports.ended.length < count) await Bun.sleep(50);
}

// On demand: a quick run, then one that takes too long.
await runner.trigger();
await ended(1);
await runner.trigger({ args: { workMs: 60_000 } });
await ended(2);
for (const line of reports.ended) console.log(line);

// The runner keeps a history of its runs, newest first.
const history = await runner.history(5);
console.log(history.map((run) => run.status).join(", "));

await app.close();
