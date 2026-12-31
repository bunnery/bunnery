import { join } from "node:path";
import process from "node:process";
import { describe, expect, it } from "bun:test";
import { SpawnExecutor } from "../lib/runner/executors/spawn";
import { makeTmpDir } from "./helpers";
import { spawnBun } from "./helpers/spawnBun";

/**
 * A `child-process` run whose parent dies without closing it (a crash, a
 * SIGKILL, a SIGTERM it does not handle) ends with it: on Linux at once,
 * whatever its handler does; elsewhere once it sees its channel close. Before,
 * on Linux too, a handler that never yielded ran on, reparented, for good.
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
  mode: "honour" | "ignore" | "spin",
  closeTimeout: number,
  signal: "SIGKILL" | "SIGTERM" = "SIGKILL",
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
      SIGNAL: signal,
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

/** Linux, where the child asks the kernel to kill it with its parent. */
const LINUX = process.platform === "linux";

describe("a child-process run whose parent dies", () => {
  // On Linux the child sets `PR_SET_PDEATHSIG` to `SIGKILL`, so the kernel
  // ends it with its parent, whatever its handler does: one that yields, one
  // that ignores its signal, and one that never yields, whose event loop
  // never runs again to see its channel close. Before, that last ran on,
  // reparented, for as long as it spun. The run's signal may abort first: a
  // dying parent's channel can close tens of milliseconds before the kernel
  // sends the signal, and a child that sees it aborts as it does elsewhere
  // (measured: 9 of 960 loaded runs, 12 to 34 ms after the parent's kill,
  // the child not yet reparented). The kill follows either way.
  for (const mode of ["honour", "ignore", "spin"] as const) {
    it.skipIf(!LINUX)(
      `ends with its parent, killed by SIGKILL, when the handler is ${mode === "honour" ? "one that honours its signal" : mode === "ignore" ? "one that ignores its signal" : "a loop that never yields"}`,
      async () => {
        const { outlivedMs } = await orphanLife(mode, 5_000);
        // Ended at once, well inside the 5 s close grace it used to be given
        // (and the 4.5 s after an abort without the kernel's signal); the
        // handler would run for a minute, 15 s here.
        expect(outlivedMs).toBeLessThan(4_000);
      },
      30_000,
    );
  }

  it.skipIf(!LINUX)(
    "ends with its parent, killed by a SIGTERM it does not handle, when the handler never yields",
    async () => {
      const { outlivedMs } = await orphanLife("spin", 5_000, "SIGTERM");
      expect(outlivedMs).toBeLessThan(4_000);
    },
    30_000,
  );

  // The kernel's signal follows the thread that started the child, so a child
  // started from a `Worker` is not tied to it: that `Worker` may end before
  // the run does, while the process lives on.
  it("is not ended with the Worker thread that started it", async () => {
    const tmp = await makeTmpDir("parent-gone-thread");
    const report = join(tmp.path, "child.json");
    const run = spawnBun(
      join(import.meta.dir, "fixtures", "processes", "parent-gone-thread.ts"),
      { REPORT_FILE: report, ABORTED_FILE: join(tmp.path, "aborted") },
    );
    let pid: number | undefined;
    try {
      const seen = await run.printed('"alive"');
      run.proc.kill("SIGKILL");
      expect(seen, await run.errors).toBe(true);
      const printed: unknown = JSON.parse(
        (await run.output).trim().split("\n").at(-1) ?? "null",
      );
      expect(printed, await run.errors).toMatchObject({ alive: true });
      if (
        typeof printed === "object" &&
        printed !== null &&
        "pid" in printed &&
        typeof printed.pid === "number"
      ) {
        pid = printed.pid;
      }
    } finally {
      run.proc.kill("SIGKILL");
      if (pid !== undefined && ours(pid).ours) {
        process.kill(pid, "SIGKILL");
      }
      await tmp.cleanup();
    }
  }, 40_000);

  // Elsewhere the child goes by its channel closing, as before.
  it.skipIf(LINUX)(
    "elsewhere, aborts its signal and exits once the handler unwinds",
    async () => {
      const { outlivedMs, aborted } = await orphanLife("honour", 5_000);
      expect(aborted).toBe(true);
      expect(outlivedMs).toBeLessThan(4_000);
    },
    30_000,
  );

  it.skipIf(LINUX)(
    "elsewhere, exits after the close grace when the handler ignores its signal",
    async () => {
      const { outlivedMs, aborted } = await orphanLife("ignore", 1_500);
      expect(aborted).toBe(true);
      expect(outlivedMs).toBeLessThan(8_000);
    },
    30_000,
  );
});
