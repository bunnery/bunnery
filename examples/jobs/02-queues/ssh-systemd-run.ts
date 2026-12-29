/**
 * Summoning a worker on your own hosts: `sshSystemdRun` from
 * `@bunnery/jobs/providers/ssh`, a transient systemd user service per unit,
 * started over SSH with `systemd-run --user`.
 *
 * ```bash
 * bun 02-queues/ssh-systemd-run.ts
 * ```
 *
 * ```ts
 * summon: { emails: { summoner: sshSystemdRun({ hosts: [{ host, hostKey }], user: "jobs", identityFile, bun: "/usr/local/bin/bun", entry: "/srv/app/worker.ts" }) } }
 * ```
 *
 * Nothing here reaches a real host: the `ssh` option points at a stand-in
 * client (`shared/ssh-host/`) that checks the pinned options and the host
 * key, then runs the remote command on this machine against stand-in
 * `systemd-run`, `systemctl` and `loginctl`. The units are real processes;
 * the keys are placeholders.
 *
 * The points that are easy to get wrong:
 *
 * - **The host key is pinned**: `hostKey` is required, checked strictly,
 *   and a host whose key changed is refused, never trusted on first use.
 * - **One unit per attempt**, named from a hash of the attempt, on a host a
 *   hash of the attempt picks: a retry lands on the same host and answers
 *   `already-running`.
 * - **A failed unit stays listed** until `systemctl --user reset-failed`,
 *   and retrying that same attempt meanwhile answers `already-running`.
 * - **Behind the shipped forced command**, set `forcedCommand: true`: a
 *   policy whose env the script would refuse (JSON, quotes, `$`) is
 *   refused when the controller is built, not on the host.
 */
import type {
  ProviderError,
  SummonRequest,
  UnitStatus,
} from "@bunnery/jobs/provider";
import type { FakeSshHost } from "../shared/ssh-host/index";
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { noopLogger } from "@bunnery/common";
import { BunJobs } from "@bunnery/jobs";
import { sshSystemdRun } from "@bunnery/jobs/providers/ssh";
import { crossProcessDriver, exampleNamespace } from "../shared/backend";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { show, step, title, waitFor } from "../shared/console";
import {
  FAKE_HOST_KEY,
  fakeSshHost,
  OTHER_HOST_KEY,
} from "../shared/ssh-host/index";
import { callContext } from "./helpers/local-calls";

title("Summoning a worker on your own hosts: sshSystemdRun");

const driver = crossProcessDriver();
const namespace = exampleNamespace("examples-ssh-systemd-run");
const opened: BunJobs[] = [];

/** The two stand-in hosts; the second listens on port 2222. */
const HOST_A = "worker-1.example.com";
const HOST_B = "worker-2.example.com";

const fake: FakeSshHost = fakeSshHost({
  [`${HOST_A}:22`]: {},
  [`${HOST_B}:2222`]: { linger: false },
});

// The "worker" each unit runs: a shell script, so nothing needs a database.
// A real deployment's `entry` is a file that calls `runSummoned(worker)`.
const dir = mkdtempSync(join(tmpdir(), "bun-jobs-ssh-example-"));
const WORKER = join(dir, "worker.sh");
writeFileSync(WORKER, "sleep 30\n");
const FAILING = join(dir, "failing.sh");
writeFileSync(FAILING, "exit 3\n");

/** The options every summoner here shares: both hosts, pinned. */
const OPTIONS = {
  hosts: [
    { host: HOST_A, hostKey: FAKE_HOST_KEY },
    { host: HOST_B, port: 2222, hostKey: FAKE_HOST_KEY },
  ],
  user: "jobs",
  identityFile: fake.identityFile,
  bun: "/bin/sh",
  entry: WORKER,
  workingDirectory: dir,
  ssh: fake.ssh,
};

/** Every unit loaded on both hosts now. */
function units() {
  return [...fake.units(`${HOST_A}:22`), ...fake.units(`${HOST_B}:2222`)];
}

/** A summon request as a controller makes one, for calling the summoner by hand. */
function attempt(id: string, over: Partial<SummonRequest> = {}): SummonRequest {
  return {
    namespace: "shop",
    queue: "emails",
    id,
    dedupeKey: id.replaceAll(/[^a-z0-9]/g, ""),
    count: 1,
    target: 1,
    demand: {
      at: Date.now(),
      paused: false,
      waiting: 1,
      dueNow: 0,
      stalled: 0,
      active: 0,
      workers: 0,
      nextDueAt: null,
      demand: 1,
      outstanding: 1,
      capped: false,
      exact: true,
    },
    reason: "manual",
    env: {},
    argv: [`--bun-jobs-summon-id=${id}`],
    maxLifetimeMs: 60_000,
    ...over,
  };
}

/** The handles a started answer carries. */
function handlesOf(answer: { status: string }): string[] {
  return (answer as { handles?: string[] }).handles ?? [];
}

/** One unit's status, read through the summoner. */
async function statusOf(
  summoner: ReturnType<typeof sshSystemdRun>,
  handle: string,
): Promise<UnitStatus | undefined> {
  const [status] = await summoner.summon.status!([handle], callContext());
  return status;
}

try {
  step("1. A waiting job starts one unit over a pinned host key");
  const jobs = new BunJobs({
    namespace: `${namespace}-start`,
    driver,
    logger: noopLogger,
    summon: {
      emails: {
        summoner: sshSystemdRun(OPTIONS),
        env: { APP_ENV: "production" },
        maxLifetime: 900_000,
        triggers: { onAdd: false, events: false, poll: false },
      },
    },
  });
  opened.push(jobs);
  await jobs.queue("emails").add("welcome", { to: "ada@example.com" });
  const result = await jobs.summonController("emails").check({ force: true });
  checkEqual(
    "the attempt started",
    result.action === "summoned" ? result.outcome : result.action,
    "started",
  );
  const [unit] = units();
  show("unit", unit?.unit ?? "none");
  check(
    "the unit is named bun-jobs- and a base32 hash",
    /^bun-jobs-[a-z2-7]{32}$/.test(unit?.unit ?? ""),
    unit?.unit,
  );
  checkEqual(
    "it runs bun, the entry, then the summon arguments",
    unit?.command.slice(0, 2),
    ["/bin/sh", WORKER],
  );
  check(
    "each summon argument is a plain word",
    (unit?.command.slice(2) ?? []).every((word) =>
      /^--bun-jobs-summon-[\w.=-]+$/.test(word),
    ) && (unit?.command.length ?? 0) > 2,
    unit?.command,
  );
  checkEqual("the policy's env crosses as -E", unit?.env, {
    APP_ENV: "production",
  });
  checkEqual("in the working directory", unit?.cwd, dir);
  checkEqual(
    "maxLifetime is systemd's RuntimeMaxSec",
    unit?.runtimeMaxMs,
    900_000,
  );
  const [call] = fake.calls();
  checkEqual(
    "the host key is checked strictly, against hostKey alone",
    [
      call?.options.StrictHostKeyChecking,
      call?.options.BatchMode,
      call?.options.GlobalKnownHostsFile,
    ],
    ["yes", "yes", "/dev/null"],
  );
  check(
    "from a known_hosts file the summoner wrote",
    readFileSync(call?.options.UserKnownHostsFile ?? "", "utf8").includes(
      FAKE_HOST_KEY,
    ),
    call?.options.UserKnownHostsFile,
  );

  step("2. The host comes from the attempt: a retry lands there, deduped");
  const spread = sshSystemdRun(OPTIONS);
  const first = await spread.summon.summon(attempt("sm_retry1"), callContext());
  const again = await spread.summon.summon(attempt("sm_retry1"), callContext());
  checkEqual("the first call starts it", first.status, "started");
  checkEqual(
    "the retry answers already-running",
    again.status,
    "already-running",
  );
  const handle = handlesOf(first)[0] ?? "";
  show("handle", handle);
  const hosts = new Set<string>();
  for (let index = 0; index < 8; index++) {
    const answer = await spread.summon.summon(
      attempt(`sm_spread${index}`),
      callContext(),
    );
    for (const one of handlesOf(answer)) hosts.add(one.split("@")[1] ?? "");
  }
  check("eight attempts spread over both hosts", hosts.size === 2, [...hosts]);
  check(
    "a port other than 22 is used as given",
    [...hosts].includes(`${HOST_B}:2222`),
    [...hosts],
  );
  await spread.summon.cancel!([handle], callContext());
  checkEqual(
    "a cancelled unit is gone, read as exited 0",
    await statusOf(spread, handle),
    {
      handle,
      state: "exited",
      exitCode: 0,
      detail: "ended cleanly; systemd keeps no unit that did",
    },
  );

  step("3. The host key is required, and a changed one is refused");
  await checkRejects(
    "no hostKey",
    () => sshSystemdRun({ ...OPTIONS, hosts: [{ host: HOST_A }] } as never),
    { name: "ConfigError", message: /hostKey is required/ },
  );
  const changed = sshSystemdRun({
    ...OPTIONS,
    hosts: [{ host: HOST_A, hostKey: OTHER_HOST_KEY }],
  });
  const refused = await changed.summon
    .summon(attempt("sm_changed"), callContext())
    .catch((error: unknown) => error);
  checkEqual(
    "a host whose key is not hostKey is misconfigured",
    (refused as ProviderError).kind,
    "misconfigured",
  );
  check(
    "and says so",
    (refused as ProviderError).message.includes(
      "host key is not the configured hostKey",
    ),
    (refused as ProviderError).message,
  );

  step("4. A failed unit stays listed until reset-failed");
  const failing = sshSystemdRun({
    ...OPTIONS,
    hosts: [OPTIONS.hosts[0]],
    entry: FAILING,
  });
  const failed = await failing.summon.summon(
    attempt("sm_failing"),
    callContext(),
  );
  const failedHandle = handlesOf(failed)[0] ?? "";
  await waitFor(
    "the unit to fail",
    async () => (await statusOf(failing, failedHandle))?.state === "failed",
  );
  checkEqual(
    "its status is failed, with the exit code",
    await statusOf(failing, failedHandle),
    { handle: failedHandle, state: "failed", exitCode: 3, detail: "exit-code" },
  );
  checkEqual(
    "retrying that attempt answers already-running",
    (await failing.summon.summon(attempt("sm_failing"), callContext())).status,
    "already-running",
  );
  // What an operator runs on the host, here through the stand-in client.
  const failedUnit = failedHandle.split("@")[0] ?? "";
  const operatorHosts = join(dir, "operator_known_hosts");
  writeFileSync(operatorHosts, `${HOST_A} ${FAKE_HOST_KEY}\n`);
  const reset = Bun.spawnSync([
    fake.ssh,
    "-o",
    "StrictHostKeyChecking=yes",
    "-o",
    `UserKnownHostsFile=${operatorHosts}`,
    "-i",
    fake.identityFile,
    "-l",
    "jobs",
    HOST_A,
    "--",
    `systemctl --user reset-failed ${failedUnit}`,
  ]);
  checkEqual("systemctl --user reset-failed <unit>", reset.exitCode, 0);
  checkEqual(
    "after reset-failed, the same attempt starts again",
    (await failing.summon.summon(attempt("sm_failing"), callContext())).status,
    "started",
  );

  step("5. Past maxLifetime systemd stops the unit: failed with timeout");
  const short = await spread.summon.summon(
    attempt("sm_short", { maxLifetimeMs: 1_000 }),
    callContext(),
  );
  const shortHandle = handlesOf(short)[0] ?? "";
  await waitFor(
    "systemd to stop the unit",
    async () => (await statusOf(spread, shortHandle))?.state === "failed",
  );
  checkEqual(
    "the result is timeout",
    (await statusOf(spread, shortHandle))?.detail,
    "timeout",
  );

  step("6. multiplex reuses one connection per host");
  const before = fake.calls().length;
  const shared = sshSystemdRun({ ...OPTIONS, multiplex: true });
  await shared.summon.summon(attempt("sm_multiplex"), callContext());
  const muxCall = fake.calls()[before];
  checkEqual(
    "ControlMaster=auto, for a minute",
    [muxCall?.options.ControlMaster, muxCall?.options.ControlPersist],
    ["auto", "60"],
  );

  step(
    "7. forcedCommand: what the host's script would refuse is refused first",
  );
  await checkRejects(
    "a JSON setting in env, behind the forced command",
    () => {
      const guarded = new BunJobs({
        namespace: `${namespace}-forced`,
        driver,
        logger: noopLogger,
        summon: {
          emails: {
            summoner: sshSystemdRun({ ...OPTIONS, forcedCommand: true }),
            env: { SETTINGS: '{"region":"eu"}' },
            triggers: { onAdd: false, events: false, poll: false },
          },
        },
      });
      opened.push(guarded);
      return guarded;
    },
    {
      name: "ConfigError",
      message:
        /sshSystemdRun with forcedCommand: the env value of SETTINGS holds a character bun-jobs-summon\.sh refuses/,
    },
  );
  // Without forcedCommand the same value is sent, quoted, and arrives whole.
  const plain = await spread.summon.summon(
    attempt("sm_json", { env: { SETTINGS: '{"region":"eu"}' } }),
    callContext(),
  );
  checkEqual("off, it starts", plain.status, "started");
  checkEqual(
    "and the value arrives whole",
    units().find((one) => one.description?.includes("sm_json") === true)?.env,
    { SETTINGS: '{"region":"eu"}' },
  );

  step("8. The shipped bun-jobs-summon.sh as the key's forced command");
  const script = join(dir, "bun-jobs-summon.sh");
  writeFileSync(
    script,
    readFileSync(
      join(
        import.meta.dir,
        "../../../packages/jobs/scripts/bun-jobs-summon.sh",
      ),
      "utf8",
    )
      .replace('\nBUN=""\n', '\nBUN="/bin/sh"\n')
      .replace('\nENTRY=""\n', `\nENTRY="${WORKER}"\n`)
      .replace('\nWORKDIR=""\n', `\nWORKDIR="${dir}"\n`)
      .replace('\nENV_NAMES=""\n', '\nENV_NAMES="APP_ENV"\n'),
  );
  chmodSync(script, 0o755);
  const restricted = fakeSshHost(
    { [`${HOST_A}:22`]: {} },
    { forcedCommand: script },
  );
  try {
    const behind = sshSystemdRun({
      ...OPTIONS,
      hosts: [OPTIONS.hosts[0]],
      identityFile: restricted.identityFile,
      ssh: restricted.ssh,
      forcedCommand: true,
    });
    checkEqual(
      "a summon the script allows starts",
      (
        await behind.summon.summon(
          attempt("sm_behind", { env: { APP_ENV: "production" } }),
          callContext(),
        )
      ).status,
      "started",
    );
    const unlisted = await behind.summon
      .summon(
        attempt("sm_unlisted", { env: { LD_PRELOAD: "/tmp/x.so" } }),
        callContext(),
      )
      .catch((error: unknown) => error);
    checkEqual(
      "a name ENV_NAMES does not list is refused on the host",
      (unlisted as ProviderError).kind,
      "misconfigured",
    );
    check(
      "with the script's reason",
      (unlisted as ProviderError).message.includes(
        "bun-jobs-summon: refused: the environment variable LD_PRELOAD is not one this key allows",
      ),
      (unlisted as ProviderError).message,
    );
  } finally {
    await restricted.close();
  }

  step("9. validate() reads systemd on each host and warns on lingering");
  const checks = await sshSystemdRun(OPTIONS).validate();
  show(
    "checks",
    checks.map((one) => `${one.id}:${one.status}`),
  );
  checkEqual(
    "a check per host, and lingering off on worker-2 is a warning",
    checks.map((one) => `${one.id}:${one.status}`),
    [
      "ssh:pass",
      `host:${HOST_A}:pass`,
      `linger:${HOST_A}:pass`,
      `host:[${HOST_B}]:2222:pass`,
      `linger:[${HOST_B}]:2222:warn`,
    ],
  );
} finally {
  for (const jobs of opened) await jobs.close().catch(() => {});
  await fake.close();
  rmSync(dir, { recursive: true, force: true });
}

summary();
