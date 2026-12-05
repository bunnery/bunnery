import { defineHandler } from "@kingsleyweb/bun-jobs";

interface Args {
  days: number;
}

export default defineHandler<Args, string>(async (ctx) => {
  const { days } = ctx.args;
  console.log(`Removing files older than ${days} days`);
  await Bun.sleep(200); // pretend to delete files
  return "removed 42 files";
});
