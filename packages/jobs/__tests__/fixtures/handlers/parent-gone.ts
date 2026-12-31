import { writeFileSync } from "node:fs";
import process from "node:process";
import { defineHandler } from "../../../lib/runner/types";

/** What the scenario passes. */
interface Args {
  /** Written with `{ pid, ppid }` once the handler runs. */
  report: string;
  /** Written once the handler sees its signal abort. */
  aborted: string;
  /**
   * `honour`: stops when its signal aborts. `ignore`: runs on for a minute.
   * `spin`: a synchronous loop that never yields, so the child's own event
   * loop never runs again.
   */
  mode: "honour" | "ignore" | "spin";
}

/**
 * A run whose parent dies under it. It reports its own pid, then runs until
 * its signal aborts (`honour`) or for a minute whatever happens (`ignore`,
 * and `spin`, which never yields).
 */
export default defineHandler<Args, string>(async (ctx) => {
  writeFileSync(
    ctx.args.report,
    JSON.stringify({ pid: process.pid, ppid: process.ppid }),
  );
  const until = Date.now() + 60_000;
  if (ctx.args.mode === "spin") {
    while (Date.now() < until) {
      // spins, never checking its signal
    }
    return "finished";
  }
  while (Date.now() < until) {
    if (ctx.signal.aborted) {
      writeFileSync(ctx.args.aborted, "1");
      if (ctx.args.mode === "honour") {
        return "unwound";
      }
    }
    await Bun.sleep(20);
  }
  return "finished";
});
