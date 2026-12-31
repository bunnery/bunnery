import { defineHandler } from "@bunnery/jobs";

export interface Args {
  days: number;
}

export default defineHandler<Args, string>(async (ctx) => {
  await Bun.sleep(200); // pretend to delete files
  return `removed files older than ${ctx.args.days} days`;
});
