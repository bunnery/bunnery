import type { ProcessorContext } from "../../../lib/queue/types";
import type { IsolatedJob } from "../../../lib/runner/executors/executor";
import { writeFileSync } from "node:fs";
import process from "node:process";

/**
 * Takes a second and a half to load, then notes it was imported
 * (`$MARKER_DIR/imported`): a stop can land once the runner has the
 * attempt's `start` but before the processor runs. Run, it notes that it
 * started (`$MARKER_DIR/started`), waits for its signal and returns
 * `"unwound"`.
 */
await Bun.sleep(1_500);
if (process.env.MARKER_DIR) {
  writeFileSync(`${process.env.MARKER_DIR}/imported`, "1");
}

export default async (_job: IsolatedJob, ctx: ProcessorContext) => {
  if (process.env.MARKER_DIR) {
    writeFileSync(`${process.env.MARKER_DIR}/started`, "1");
  }
  while (!ctx.signal.aborted) {
    await Bun.sleep(5);
  }
  return "unwound";
};
