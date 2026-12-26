import { defineHandler } from "@bunnery/jobs";

// Bree's job file, as a handler. workerData is ctx.args.
export default defineHandler<{ team: string }, string>(async (ctx) => {
  await Bun.sleep(50); // pretend to build the report
  return `report sent to ${ctx.args.team}`;
});
