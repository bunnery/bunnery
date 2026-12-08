import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { makeTmpDir } from "./helpers";
import { spawnBun } from "./helpers/spawnBun";

/**
 * Whether a process whose only work is listening for events stays up.
 *
 * The drivers' event polls are unref'd, so on SQL, the file driver and memory
 * nothing held a listener's process: a queue with `subscribe: true`, or a
 * `JobsNotifier`, let it exit the moment it had connected. On Redis and
 * MongoDB their clients held it, so the same program behaved differently by
 * backend. A subscribed queue and a started notifier now hold the process
 * until `close()`, on every driver (#1002). Tested in a real process, because in a
 * test runner the event loop is kept alive by the runner itself.
 */

const script = join(import.meta.dir, "fixtures", "processes", "listener.ts");

/** Starts the listener and waits until it says it is listening. */
async function startListener(env: Record<string, string>) {
  const child = spawnBun(script, env);
  const listening = await Promise.race([
    child.printed('"event":"listening"'),
    Bun.sleep(15_000).then(() => false),
  ]);
  if (!listening) {
    child.proc.kill("SIGKILL");
  }
  // Its stderr, when it never got there, says why.
  expect({
    listening,
    stderr: listening ? "" : await child.errors,
  }).toEqual({ listening: true, stderr: "" });
  return child;
}

/** Whether the child is still running after `ms`, or how it ended. */
async function aliveAfter(
  child: ReturnType<typeof spawnBun>,
  ms: number,
): Promise<string> {
  return await Promise.race([
    child.exited.then((code) => `exited with ${code}`),
    Bun.sleep(ms).then(() => "alive"),
  ]);
}

/** Closes the child with SIGTERM and returns its exit code. */
async function closeChild(
  child: ReturnType<typeof spawnBun>,
): Promise<number | string> {
  child.proc.kill("SIGTERM");
  return await Promise.race([
    child.exited,
    Bun.sleep(10_000).then(() => {
      child.proc.kill("SIGKILL");
      return "still running after close";
    }),
  ]);
}

describe("a process that only listens for events", () => {
  for (const backend of ["memory", "sqlite"] as const) {
    for (const listen of ["queue", "notifier"] as const) {
      it(`stays up on ${backend} with a ${listen === "queue" ? "subscribed queue" : "notifier"}, and exits once closed`, async () => {
        const tmp = await makeTmpDir("listener");
        try {
          const env: Record<string, string> = { LISTEN: listen };
          if (backend === "sqlite") {
            env.DB = join(tmp.path, "jobs.db");
          }
          const child = await startListener(env);

          // A listener that did not hold its process would let it exit
          // within milliseconds of printing `listening`.
          expect(await aliveAfter(child, 1_000)).toBe("alive");

          expect(await closeChild(child)).toBe(0);
          expect(await child.output).toContain('"event":"closed"');
        } finally {
          await tmp.cleanup();
        }
      }, 30_000);
    }
  }

  it("still exits by itself when the queue does not subscribe", async () => {
    const tmp = await makeTmpDir("listener");
    try {
      const child = spawnBun(script, {
        LISTEN: "none",
        DB: join(tmp.path, "jobs.db"),
      });
      const outcome = await Promise.race([
        child.exited.then((code) => `exited with ${code}`),
        Bun.sleep(8_000).then(() => {
          child.proc.kill("SIGKILL");
          return "alive";
        }),
      ]);
      expect(outcome).toBe("exited with 0");
      expect(await child.output).toContain('"event":"listening"');
    } finally {
      await tmp.cleanup();
    }
  }, 30_000);
});
