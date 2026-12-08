import { appendFileSync } from "node:fs";
import { defineHandler } from "@kingsleyweb/bun-jobs";

interface Args {
  server: string;
}

export default defineHandler<Args, void>((ctx) => {
  // One line per run: which two-second slot it ran in, and on which server.
  const slot = Math.floor(Date.now() / 2000);
  appendFileSync("runs.log", `${slot} ${ctx.args.server}\n`);
});
