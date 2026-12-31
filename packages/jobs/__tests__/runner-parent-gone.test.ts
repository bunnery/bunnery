import { join } from "node:path";
import process from "node:process";
import { describe, expect, it } from "bun:test";
import { SpawnExecutor } from "../lib/runner/executors/spawn";
import { makeTmpDir } from "./helpers";
import { spawnBun } from "./helpers/spawnBun";

/**
 * A `child-process` run whose parent dies without closing it (a crash, a
 * SIGKILL) ends too: its signal aborts, and the child exits once the handler
 * unwinds, or after the close grace when it does not. Before, such a child
 * was reparented and ran its handler to the end, however long that took.
 *
 * Tested with a real parent that kills itself, since only then does the
 * child's channel close. The child is identified by the pid it reports, and
 * killed afterwards when it is still alive and still this tree's.
 */

const scenario = join(
  import.meta.dir,
  "fixtures",
  "processes",
  "parent-gone.ts",
);

/** Whether `pid` runs, and is this tree's `spawn-entry.ts`. */
function ours(pid: number): { alive: boolean; ours: boolean } {
  const { stdout } = Bun.spawnSync([
    "ps",
    "-o",
    "stat=,args=",
    "-p",
    String(pid),
  ]);
  const line = stdout.toString().trim();
  if (line.length === 0 || line.startsWith("Z")) {
    return { alive: false, ours: false };
  }
  return { alive: true, ours: line.includes(SpawnExecutor.entry) };
}

/** Runs the scenario; answers how long the child outlived its parent. */
async function orphanLife(
  mode: "honour" | "ignore",
  closeTimeout: number,
): Promise<{ outlivedMs: number; aborted: boolean }> {
  const tmp = await makeTmpDir("parent-gone");
  const report = join(tmp.path, "child.json");
  const abortedFile = join(tmp.path, "aborted");
  let pid: number | undefined;
  try {
    const run = spawnBun(scenario, {
      REPORT_FILE: report,
      ABORTED_FILE: abortedFile,
      MODE: mode,
      CLOSE_TIMEOUT: String(closeTimeout),
    });
    const exitCode = await run.exited;
    const died = Date.now();
    const text = await Bun.file(report)
      .text()
      .catch(() => "");
    if (text.length === 0) {
      throw new Error(
        `The child never reported (scenario exit ${exitCode}): ${await run.errors}`,
      );
    }
    pid = (JSON.parse(text) as { pid: number }).pid;
    const by = died + 15_000;
    while (ours(pid).alive && Date.now() < by) {
      await Bun.sleep(25);
    }
    return {
      outlivedMs: Date.now() - died,
      aborted: await Bun.file(abortedFile).exists(),
    };
  } finally {
    if (pid !== undefined && ours(pid).ours) {
      process.kill(pid, "SIGKILL");
    }
    await tmp.cleanup();
  }
}

describe("a child-process run whose parent dies", () => {
  it("aborts its signal and exits once the handler unwinds", async () => {
    const { outlivedMs, aborted } = await orphanLife("honour", 5_000);
    expect(aborted).toBe(true);
    // Well inside the 5 s grace: it ended when the handler did.
    expect(outlivedMs).toBeLessThan(4_000);
  }, 30_000);

  it("exits after the close grace when the handler ignores its signal", async () => {
    const { outlivedMs, aborted } = await orphanLife("ignore", 1_500);
    expect(aborted).toBe(true);
    // The handler would run for a minute; the child ends near 1 s (the grace
    // less its 500 ms margin), with room for a loaded machine.
    expect(outlivedMs).toBeLessThan(8_000);
  }, 30_000);
});
