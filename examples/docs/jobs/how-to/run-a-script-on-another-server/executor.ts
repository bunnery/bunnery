import type { RemoteRunContext } from "@bunnery/jobs/remote";
import type { Report, ReportArgs } from "./report";
import process from "node:process";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { serveHttp } from "@bunnery/jobs/remote/serve";

// The other server: it runs each run it is sent.
async function nightlyReport(
  run: RemoteRunContext<ReportArgs>,
): Promise<Report> {
  await run.log(`building the report for ${run.args.day}`);
  await run.progress(50);
  await Bun.sleep(100); // pretend to query the database
  return { day: run.args.day, rows: 3 };
}

const executor = createRemoteExecutor({
  secret:
    process.env.EXECUTOR_SECRET ?? "replace-me-with-at-least-32-characters",
  runs: { "nightly-report": nightlyReport },
});
const server = serveHttp(executor, { port: 4000 });
console.log(`Executor on ${server.url}`);
