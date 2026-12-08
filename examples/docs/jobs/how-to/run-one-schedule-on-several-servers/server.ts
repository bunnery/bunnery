import { BunRunner } from "@kingsleyweb/bun-jobs";

const server = Bun.argv[2] ?? "a";
const scope = Bun.argv[3] === "process" ? "process" : "cluster";

const runner = new BunRunner({
  id: "report",
  namespace: "my-app",
  file: new URL("./report.ts", import.meta.url),
  schedule: "*/2 * * * * *", // every 2 seconds, so you can watch it
  args: { server },
  // Every server shares one store: this is where the claim lives.
  driver: { type: "sql", url: "sqlite://jobs.db" },
  // Runs may overlap, so no lock; the claim keeps one run per time.
  runMode: "parallel",
  scheduleScope: scope,
});

await runner.start();
await Bun.sleep(7000);
await runner.stop();
