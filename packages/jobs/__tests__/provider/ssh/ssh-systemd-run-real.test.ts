import type { FakeSshHost } from "./fake-ssh-host";
import type {
  ProviderCallContext,
  SummonRequest,
} from "../../../lib/provider/index";
import { noopLogger } from "@bunnery/common";
import { afterAll, describe, expect, it } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { sshSystemdRun } from "../../../lib/providers/ssh";
import { unitName } from "../../../lib/providers/ssh/remote";
import { FAKE_HOST_KEY, fakeSshHost } from "./fake-ssh-host";

/**
 * `sshSystemdRun`'s remote commands against this machine's real systemd
 * user manager: the fake `ssh` checks the options and runs each command
 * with the host's own `systemd-run`, `systemctl` and `loginctl`. It proves
 * what the fakes assume (the "already loaded" refusal, the properties
 * `status()` reads, a clean end unloading the unit, a failure staying
 * loaded, `RuntimeMaxSec`). Without a user manager it skips, visibly.
 */

/** Whether `systemctl --user` reaches a user manager here. */
const reachable =
  process.platform === "linux" &&
  Bun.which("systemd-run") !== null &&
  Bun.spawnSync(["systemctl", "--user", "show-environment"], {
    stdout: "ignore",
    stderr: "ignore",
  }).exitCode === 0;

const HOST = "worker-1.example.com";
/** Unique to this run, so its units never meet another run's. */
const NAMESPACE = `t${process.pid}${Date.now().toString(36)}`;

const fakes: FakeSshHost[] = [];
const units = new Set<string>();
afterAll(async () => {
  for (const unit of units) {
    Bun.spawnSync(["systemctl", "--user", "stop", `${unit}.service`], {
      stdout: "ignore",
      stderr: "ignore",
    });
    Bun.spawnSync(["systemctl", "--user", "reset-failed", `${unit}.service`], {
      stdout: "ignore",
      stderr: "ignore",
    });
  }
  await Promise.all(fakes.map(async (fake) => await fake.close()));
});

/** A call context. */
function context(): ProviderCallContext {
  return {
    signal: new AbortController().signal,
    logger: noopLogger,
    fetch,
    now: () => Date.now(),
  };
}

/** A request whose unit runs `/bin/sh -c <script>`. */
function request(key: string, script: string, maxLifetimeMs = 60_000) {
  units.add(unitName(NAMESPACE, "emails", key));
  return {
    namespace: NAMESPACE,
    queue: "emails",
    id: `sm_${key}`,
    dedupeKey: key,
    count: 1,
    target: 1,
    demand: { waiting: 1, active: 0, delayed: 0, workers: 0, capacity: 0 },
    reason: "backlog",
    env: { NOTE: `it's "quoted" $HOME` },
    argv: ["-c", script],
    maxLifetimeMs,
  } as unknown as SummonRequest;
}

/** Waits for a unit's status to leave `running`/`pending`. */
async function settled(
  provider: ReturnType<typeof sshSystemdRun>,
  handle: string,
  withinMs: number,
) {
  const until = Date.now() + withinMs;
  for (;;) {
    const [status] = await provider.summon.status!([handle], context());
    if (!["running", "pending"].includes(status.state) || Date.now() > until) {
      return status;
    }
    await Bun.sleep(100);
  }
}

// Without a user manager every test here shows as skipped, under this name.
describe.skipIf(!reachable)(
  "sshSystemdRun on this machine's systemd (needs a systemd user manager)",
  () => {
    const fake = fakeSshHost({ [`${HOST}:22`]: {} }, { realSystemd: true });
    fakes.push(fake);
    const withScript = sshSystemdRun({
      hosts: [{ host: HOST, hostKey: FAKE_HOST_KEY }],
      user: "jobs",
      identityFile: fake.identityFile,
      bun: "/usr/bin/env",
      entry: "/bin/sh",
      ssh: fake.ssh,
    });

    it("starts a unit once, reads it running, and a stop ends it cleanly", async () => {
      const first = await withScript.summon.summon(
        request(
          "aaa",
          `printf %s "$NOTE" > ${join(fake.dir, "note")} && sleep 30`,
        ),
        context(),
      );
      expect(first.status).toBe("started");
      const handle = (first as { handles: string[] }).handles[0];
      const again = await withScript.summon.summon(
        request("aaa", "sleep 30"),
        context(),
      );
      expect(again).toEqual({ status: "already-running", handles: [handle] });
      const [running] = await withScript.summon.status!([handle], context());
      expect(["running", "pending"]).toContain(running.state);
      // The env value crossed ssh, the remote shell and systemd unchanged.
      const note = join(fake.dir, "note");
      for (let tries = 0; tries < 50 && !existsSync(note); tries++) {
        await Bun.sleep(50);
      }
      expect(readFileSync(note, "utf8")).toBe(`it's "quoted" $HOME`);
      await withScript.summon.cancel!([handle], context());
      expect(await settled(withScript, handle, 5_000)).toMatchObject({
        state: "exited",
        exitCode: 0,
      });
      // A second stop finds nothing loaded: not an error.
      await withScript.summon.cancel!([handle], context());
    });

    it("keeps a failed unit's exit status", async () => {
      const answer = await withScript.summon.summon(
        request("bbb", "exit 3"),
        context(),
      );
      const handle = (answer as { handles: string[] }).handles[0];
      expect(await settled(withScript, handle, 5_000)).toEqual({
        handle,
        state: "failed",
        exitCode: 3,
        detail: "exit-code",
      });
    });

    it("ends a unit at its lifetime, as a timeout", async () => {
      const answer = await withScript.summon.summon(
        request("ccc", "sleep 30", 1_000),
        context(),
      );
      const handle = (answer as { handles: string[] }).handles[0];
      expect(await settled(withScript, handle, 8_000)).toMatchObject({
        state: "failed",
        detail: "timeout",
      });
    });

    it("validate() reads systemd's version and the lingering", async () => {
      const checks = await withScript.validate(context());
      expect(checks.map((one) => one.id)).toEqual([
        "ssh",
        `host:${HOST}`,
        `linger:${HOST}`,
      ]);
      expect(checks[1]).toMatchObject({ status: "pass" });
      expect(checks[1].detail).toStartWith("systemd ");
      expect(["pass", "warn"]).toContain(checks[2].status);
    });
  },
);
