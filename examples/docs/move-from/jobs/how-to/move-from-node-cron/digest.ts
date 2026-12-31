import { defineHandler } from "@bunnery/jobs";

// The body of your old cron callback, as a handler.
export default defineHandler<{ team: string }, string>(async (ctx) => {
  await Bun.sleep(50); // pretend to send the digest
  return `digest sent to ${ctx.args.team}`;
});
