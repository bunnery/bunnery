/**
 * The kit's `spawnExecutor`: it waits for the ready line, freezes the
 * executor itself (not the `timeout` that bounds its life), and fails
 * plainly when the process exits or stays silent.
 */
import { describe, expect, it } from "bun:test";
import { spawnExecutor } from "../../../lib/remote/testing/spawn";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("spawnExecutor", () => {
  it("reads a custom ready line, and freeze stops the process itself", async () => {
    let ticks = 0;
    const spawned = await spawnExecutor({
      command: [
        "sh",
        "-c",
        "echo 'ready at http://127.0.0.1:1/jobs'; while :; do echo tick; sleep 0.02; done",
      ],
      ready: ({ text }) => /^ready at (\S+)$/.exec(text)?.[1],
      onLine: ({ text }) => {
        if (text === "tick") {
          ticks += 1;
        }
      },
    });
    try {
      expect(spawned.url).toBe("http://127.0.0.1:1/jobs");
      await sleep(200);
      expect(ticks).toBeGreaterThan(0);
      spawned.freeze();
      await sleep(100);
      const frozen = ticks;
      await sleep(300);
      // The control for the pid: freezing `timeout` instead would let these run on.
      expect(ticks).toBe(frozen);
      spawned.thaw();
      await sleep(300);
      expect(ticks).toBeGreaterThan(frozen);
    } finally {
      await spawned.kill();
    }
  });

  it("takes the pid from a JSON ready line", async () => {
    const spawned = await spawnExecutor({
      command: [
        "sh",
        "-c",
        'echo "{\\"listening\\":\\"http://127.0.0.1:2/\\",\\"pid\\":$$}"; exec sleep 30',
      ],
    });
    try {
      expect(spawned.url).toBe("http://127.0.0.1:2/");
      expect(spawned.pid).toBeGreaterThan(0);
      // The ready line is printed just before `exec`: give it a moment.
      let comm = "";
      for (let tries = 0; tries < 50 && comm !== "sleep\n"; tries += 1) {
        comm = await Bun.file(`/proc/${spawned.pid}/comm`).text();
        await sleep(20);
      }
      expect(comm).toBe("sleep\n");
    } finally {
      await spawned.kill();
    }
  });

  it("fails when the process ends before it is ready", async () => {
    await expect(
      spawnExecutor({ command: ["sh", "-c", "echo not ready; exit 3"] }),
    ).rejects.toThrow("ended before it said where it listens");
  });

  it("fails, and kills it, when it stays silent past readyTimeoutMs", async () => {
    const started = Date.now();
    await expect(
      spawnExecutor({ command: ["sleep", "30"], readyTimeoutMs: 300 }),
    ).rejects.toThrow("did not say where it listens within 300 ms");
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  it("refuses an empty command", async () => {
    await expect(spawnExecutor({ command: [] })).rejects.toThrow(TypeError);
  });
});
