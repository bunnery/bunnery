import type { ReportArgs } from "../report.interface";
import { defineHandler } from "@bunnery/jobs";

// The script a runner runs, in a process of its own. Its default export is
// the handler; what it returns is the run's result.
export default defineHandler<ReportArgs, string>(async (ctx) => {
  const workMs = ctx.args?.workMs ?? 50;
  await Bun.sleep(workMs);
  return `report built in ${workMs} ms`;
});
