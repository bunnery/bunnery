import { existsSync } from "node:fs";
import process from "node:process";
import { noopLogger } from "@bunnery/common";
import { BunRunner } from "../../../lib/index";

/**
 * A process that starts a child-process run and then dies with SIGKILL, as a
 * crashed or killed app does: no `close` reaches the child. Whether the child
 * notices and ends is what the test checks from outside.
 */

const report = process.env.REPORT_FILE!;
const runner = new BunRunner({
  id: `parent-gone-${process.pid}`,
  namespace: `parent-gone-${process.pid}`,
  file: new URL("../handlers/parent-gone.ts", import.meta.url),
  closeTimeout: Number(process.env.CLOSE_TIMEOUT ?? 5_000),
  logger: noopLogger,
});
await runner.start();
void runner
  .trigger({
    args: {
      report,
      aborted: process.env.ABORTED_FILE!,
      mode: process.env.MODE ?? "honour",
    },
  })
  .catch(() => {});
const by = Date.now() + 30_000;
while (!existsSync(report) && Date.now() < by) {
  await Bun.sleep(10);
}
process.kill(process.pid, "SIGKILL");
