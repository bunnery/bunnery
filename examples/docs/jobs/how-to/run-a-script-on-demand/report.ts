import { defineHandler } from "@bunnery/jobs";

interface Args {
  month: string;
}

export default defineHandler<Args, string>(async (ctx) => {
  await Bun.sleep(300); // pretend to build the report
  return `report for ${ctx.args.month}`;
});
