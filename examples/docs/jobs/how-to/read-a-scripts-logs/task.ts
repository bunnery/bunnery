import { defineHandler } from "@bunnery/jobs";

export default defineHandler<{ batches: number }, string>(async (ctx) => {
  console.log("connecting with DB_PASSWORD=hunter2");
  for (let batch = 1; batch <= ctx.args.batches; batch++) {
    console.log(`indexed batch ${batch}`);
  }
  ctx.log("done", { fields: { rows: ctx.args.batches * 100 } });
  return "reindexed";
});
