/**
 * The kit's `spawnExecutor`: it waits for the ready line, freezes the
 * executor itself (not the `timeout` that bounds its life), and fails
 * plainly when the process exits or stays silent.
 */
import process from "node:process";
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
      await spawned.freeze();
      await sleep(100);
      const frozen = ticks;
      await sleep(300);
      // The control for the pid: freezing `timeout` instead would let these run on.
      expect(ticks).toBe(frozen);
      await spawned.thaw();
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

  it("keeps the jobs it reports starting, its stderr, and its exit after stop", async () => {
    const spawned = await spawnExecutor({
      label: "shell",
      command: [
        "sh",
        "-c",
        [
          `echo '{"listening":"http://127.0.0.1:3/"}'`,
          `echo '{"ran":"echo","job":"j1","attempt":1,"at":5}'`,
          `echo 'not json' ; echo 'warned' >&2`,
          `trap 'echo draining >&2; exit 7' TERM`,
          `while :; do sleep 0.05; done`,
        ].join("; "),
      ],
    });
    try {
      await sleep(300);
      expect(spawned.ran).toEqual([
        { ran: "echo", job: "j1", attempt: 1, at: 5 },
      ]);
      expect(spawned.output).toContain("warned");
      await spawned.stop();
      expect(await spawned.exited).toBe(7);
      expect(spawned.output).toContain("draining");
    } finally {
      await spawned.kill();
    }
  });

  it("exited reads null when a signal ended it", async () => {
    const spawned = await spawnExecutor({
      command: [
        "sh",
        "-c",
        `echo '{"listening":"http://127.0.0.1:4/"}'; exec sleep 30`,
      ],
    });
    await spawned.kill();
    expect(await spawned.exited).toBeNull();
  });

  it("names the label and the stderr when the process ends before it is ready", async () => {
    await expect(
      spawnExecutor({
        label: "rust",
        command: ["sh", "-c", "echo 'no toolchain' >&2; sleep 0.2; exit 3"],
      }),
    ).rejects.toThrow(
      /the rust executor ended before it said where it listens: no toolchain/,
    );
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
  it("routes every control through `signal` when given, and hands stderr to onStderr", async () => {
    const sent: string[] = [];
    const errors: string[] = [];
    const decoder = new TextDecoder();
    const spawned = await spawnExecutor({
      label: "routed",
      command: [
        "sh",
        "-c",
        'echo oops >&2; echo "{\\"listening\\":\\"http://127.0.0.1:3/\\",\\"pid\\":1}"; exec sleep 30',
      ],
      onStderr: (chunk) => errors.push(decoder.decode(chunk)),
      // A stand-in for `docker pause` and friends: records, and forwards
      // to the real process so the kill still ends it.
      signal: async (signal) => {
        sent.push(signal);
        // `pid` is the spawned command (the `timeout` wrapper, where there
        // is one): signal its child too, so nothing outlives the test.
        const children = await Bun.file(
          `/proc/${spawned.pid}/task/${spawned.pid}/children`,
        )
          .text()
          .catch(() => "");
        for (const child of children.trim().split(/\s+/).filter(Boolean)) {
          process.kill(Number(child), signal);
        }
      },
    });
    // The ready line's pid (1) is ignored: signalling it would be wrong.
    expect(spawned.pid).not.toBe(1);
    await spawned.freeze();
    await spawned.thaw();
    await spawned.kill();
    expect(sent).toEqual(["SIGSTOP", "SIGCONT", "SIGCONT", "SIGKILL"]);
    expect(errors.join("")).toContain("oops");
  });
});
