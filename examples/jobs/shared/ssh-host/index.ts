/**
 * A stand-in SSH host for the `sshSystemdRun` examples, the same one
 * @bunnery/jobs' own tests use: a directory holding a stand-in
 * `ssh` client (the provider's `ssh` option) and the fake `systemd-run`,
 * `systemctl` and `loginctl` it runs the remote command against, each a
 * small script under `fake/`. No sshd, no network and no real host: the
 * "remote" side is `sh -c` on this machine, so quoting, the unit-name
 * dedupe, the lifetime and the stop are real processes doing real things.
 * The keys are placeholders.
 */
import type { FakeConfig, FakeHostEntry, FakeUnitState } from "./fake/state";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { readState, unitsDir } from "./fake/state";

/** A placeholder host key, shaped like an Ed25519 one; no real key. */
export const FAKE_HOST_KEY =
  "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIFakeHostKeyForTestsOnlyNotARealKey000000";

/** Another placeholder key, for a host whose key changed. */
export const OTHER_HOST_KEY =
  "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOtherFakeHostKeyForTestsOnlyNotReal0000";

/** The login user the fake hosts take. */
export const FAKE_USER = "jobs";

/** One call the fake `ssh` received. */
export interface FakeSshCall {
  /** The destination. */
  host: string;
  /** The port. */
  port: number;
  /** The login user. */
  user?: string;
  /** The `-i` file. */
  identity?: string;
  /** Every `-o` option, by name. */
  options: Record<string, string>;
  /** The remote command, as one string. */
  command: string;
}

/** A running fake. */
export interface FakeSshHost {
  /** The fake directory. */
  dir: string;
  /** The fake `ssh` client's path: the provider's `ssh` option. */
  ssh: string;
  /** A placeholder private key's path: the provider's `identityFile`. */
  identityFile: string;
  /** Every call so far. */
  calls: () => FakeSshCall[];
  /** Changes a host's entry (a fault, its key, lingering). */
  edit: (host: string, change: Partial<FakeHostEntry>) => void;
  /** The units loaded on a host now. */
  units: (host: string) => FakeUnitState[];
  /** Kills every unit's processes and removes the directory. */
  close: () => Promise<void>;
}

/** The names of the fake commands, each a script in `fake/`. */
const COMMANDS = ["ssh", "systemd-run", "systemctl", "loginctl"] as const;

/** Builds a fake for these hosts, keyed `host:port`. */
export function fakeSshHost(
  /** The hosts, by `host:port`. */
  hosts: Record<string, Partial<FakeHostEntry>>,
  /** Run the remote commands against this machine's real systemd user manager. */
  options: { realSystemd?: boolean; forcedCommand?: string } = {},
): FakeSshHost {
  const dir = mkdtempSync(join(tmpdir(), "bun-jobs-fake-ssh-"));
  const bin = join(dir, "bin");
  mkdirSync(bin);
  for (const name of COMMANDS) {
    const path = join(bin, name);
    writeFileSync(
      path,
      `#!/bin/sh\nFAKE_SSH_DIR=${JSON.stringify(dir)} exec ${JSON.stringify(process.execPath)} ${JSON.stringify(join(import.meta.dir, "fake", `${name}.ts`))} "$@"\n`,
    );
    chmodSync(path, 0o755);
  }
  const config: FakeConfig = {
    hosts: Object.fromEntries(
      Object.entries(hosts).map(([key, entry]) => [
        key,
        { key: FAKE_HOST_KEY, user: FAKE_USER, ...entry },
      ]),
    ),
    ...(options.realSystemd === true ? { realSystemd: true } : {}),
    ...(options.forcedCommand === undefined
      ? {}
      : { forcedCommand: options.forcedCommand }),
  };
  const write = (): void => {
    writeFileSync(join(dir, "hosts.json"), JSON.stringify(config));
  };
  write();
  const identityFile = join(dir, "id_ed25519");
  writeFileSync(identityFile, "placeholder-not-a-key\n", { mode: 0o600 });
  return {
    dir,
    ssh: join(bin, "ssh"),
    identityFile,
    calls: () => {
      const path = join(dir, "calls.jsonl");
      if (!existsSync(path)) return [];
      return readFileSync(path, "utf8")
        .split("\n")
        .filter((line) => line !== "")
        .map((line) => JSON.parse(line) as FakeSshCall);
    },
    edit: (host, change) => {
      const entry = config.hosts[host];
      if (entry === undefined) throw new Error(`no fake host ${host}`);
      Object.assign(entry, change);
      write();
    },
    units: (host) => {
      const where = unitsDir(host, dir);
      if (!existsSync(where)) return [];
      return readdirSync(where)
        .filter((name) => name.endsWith(".json"))
        .map((name) => readState(join(where, name)))
        .filter((state): state is FakeUnitState => state !== undefined);
    },
    close: async () => {
      const root = join(dir, "units");
      if (existsSync(root)) {
        for (const host of readdirSync(root)) {
          for (const name of readdirSync(join(root, host))) {
            if (!name.endsWith(".json")) continue;
            const state = readState(join(root, host, name));
            for (const pid of [state?.mainPid, state?.supervisor]) {
              if (pid === undefined) continue;
              try {
                process.kill(pid, "SIGKILL");
              } catch {
                // Already gone.
              }
            }
          }
        }
      }
      await Bun.sleep(20);
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
