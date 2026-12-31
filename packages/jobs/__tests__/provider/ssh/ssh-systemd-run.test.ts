import type { FakeSshHost } from "./fake-ssh-host";
import type {
  ProviderCallContext,
  SummonRequest,
} from "../../../lib/provider/index";
import { noopLogger } from "@bunnery/common";
import { afterEach, describe, expect, it, setDefaultTimeout } from "bun:test";
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { ConfigError } from "../../../lib/index";
import { ProviderError } from "../../../lib/provider/index";
import {
  assertConformance,
  CONFORMANCE_WORKER,
  runProviderConformance,
} from "../../../lib/provider/testing/index";
import { sshSystemdRun } from "../../../lib/providers/ssh";
import {
  shellJoin,
  shellQuote,
  unitName,
} from "../../../lib/providers/ssh/remote";
import { DROPPED_RETRY_MS } from "../../../lib/providers/ssh/systemd-run";
import { FAKE_HOST_KEY, fakeSshHost, OTHER_HOST_KEY } from "./fake-ssh-host";

/**
 * `sshSystemdRun` against a fake SSH host (`fake-ssh-host.ts`): a fake
 * `ssh` client that checks the pinned options and the host key, then runs
 * the remote command with `sh -c` against a fake `systemd-run` and
 * `systemctl`. The conformance kit runs self-hosted, as for `localCompute`:
 * the units are real processes. No sshd, no network, no credentials.
 */

// The kit starts real worker processes.
setDefaultTimeout(240_000);

/** The fake hosts. */
const HOST_A = "worker-1.example.com";
const HOST_B = "worker-2.example.com";

const fakes: FakeSshHost[] = [];
afterEach(async () => {
  await Promise.all(fakes.splice(0).map(async (fake) => await fake.close()));
});

/** A fake with two hosts, the second on port 2222. */
function twoHosts(): FakeSshHost {
  const fake = fakeSshHost({ [`${HOST_A}:22`]: {}, [`${HOST_B}:2222`]: {} });
  fakes.push(fake);
  return fake;
}

/** The options for a fake: by default each unit runs `/bin/sleep <argv>`. */
function optionsFor(fake: FakeSshHost, entry = "/bin/sleep") {
  return {
    hosts: [
      { host: HOST_A, hostKey: FAKE_HOST_KEY },
      { host: HOST_B, port: 2222, hostKey: [FAKE_HOST_KEY] },
    ],
    user: "jobs",
    identityFile: fake.identityFile,
    bun: entry === "/bin/sleep" ? "/usr/bin/env" : process.execPath,
    entry,
    ssh: fake.ssh,
  };
}

/** A call context. */
function context(signal = new AbortController().signal): ProviderCallContext {
  return {
    signal,
    logger: noopLogger,
    fetch,
    now: () => Date.now(),
  };
}

/** A request for one queue; `argv` is what `/bin/sleep` is given. */
function request(over: Partial<SummonRequest> = {}): SummonRequest {
  return {
    namespace: "shop",
    queue: "emails",
    id: "sm_abc123",
    dedupeKey: "smabc123",
    count: 1,
    target: 1,
    demand: { waiting: 1, active: 0, delayed: 0, workers: 0, capacity: 0 },
    reason: "backlog",
    env: {},
    argv: ["30"],
    maxLifetimeMs: 60_000,
    ...over,
  } as SummonRequest;
}

/** Every unit on both fake hosts. */
function allUnits(fake: FakeSshHost) {
  return [...fake.units(`${HOST_A}:22`), ...fake.units(`${HOST_B}:2222`)];
}

describe("sshSystemdRun", () => {
  it("passes the conformance kit, self-hosted, on two hosts", async () => {
    const fake = twoHosts();
    const report = await runProviderConformance(sshSystemdRun, {
      config: optionsFor(fake, CONFORMANCE_WORKER),
      invalidConfigs: [
        { config: { ...optionsFor(fake), hosts: [] }, path: "hosts" },
        {
          config: { ...optionsFor(fake), hosts: [{ host: HOST_A }] },
          path: "hosts.0.hostKey",
        },
        { config: { ...optionsFor(fake), bun: "bun" }, path: "bun" },
        { config: { ...optionsFor(fake), entry: "worker.ts" }, path: "entry" },
        { config: { ...optionsFor(fake), user: "" }, path: "user" },
      ],
      platform: "none",
    });
    assertConformance(report);
    const notPassed = [
      "summon.config.rejects-invalid",
      "summon.dedupe.same-key-one-unit",
      "summon.concurrency.distinct-ids",
      "summon.concurrency.same-id-one-unit",
      "summon.timeouts.rejects-on-abort",
      "summon.timeouts.no-timer-left",
      "summon.status.knows-handles",
      "summon.status.cancel-stops-pending",
      "summon.lifetime.enforced",
      "summon.describe.facts",
      "summon.validate.healthy",
      "summon.argv.round-trip",
      "summon.handoff.started",
      "summon.handoff.released",
      "summon.handoff.drained",
      "summon.handoff.shared-unit",
      "summon.cas.one-call",
    ].filter(
      (id) => report.checks.find((check) => check.id === id)?.status !== "pass",
    );
    expect(notPassed).toEqual([]);
    expect(report.checks.filter((check) => check.status === "warn")).toEqual(
      [],
    );
  });

  it("pins every ssh option and checks the host against hostKey alone", async () => {
    const fake = twoHosts();
    const provider = sshSystemdRun(optionsFor(fake));
    const answer = await provider.summon.summon(request(), context());
    expect(answer.status).toBe("started");
    const [call] = fake.calls();
    expect(call.options).toMatchObject({
      BatchMode: "yes",
      StrictHostKeyChecking: "yes",
      GlobalKnownHostsFile: "/dev/null",
      IdentitiesOnly: "yes",
      ConnectTimeout: "10",
      ServerAliveInterval: "15",
    });
    expect(call.options.UserKnownHostsFile).toMatch(/known_hosts$/);
    expect(call.options.ControlMaster).toBeUndefined();
    expect(call.identity).toBe(fake.identityFile);
    expect(call.user).toBe("jobs");
    // A changed host key is refused, never learned.
    fake.edit(`${HOST_A}:22`, { key: OTHER_HOST_KEY });
    fake.edit(`${HOST_B}:2222`, { key: OTHER_HOST_KEY });
    const refused = await provider.summon
      .summon(request({ id: "sm_other", dedupeKey: "smother" }), context())
      .catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(ProviderError);
    expect((refused as ProviderError).kind).toBe("misconfigured");
    expect((refused as ProviderError).platformCode).toBe("host-key");
  });

  it("turns multiplexing on with a private ControlPath", async () => {
    const fake = twoHosts();
    const provider = sshSystemdRun({ ...optionsFor(fake), multiplex: true });
    await provider.summon.summon(request(), context());
    const [call] = fake.calls();
    expect(call.options.ControlMaster).toBe("auto");
    expect(call.options.ControlPath).toMatch(/bun-jobs-ssh-[^/]+\/%C$/);
    expect(call.options.ControlPersist).toBe("60");
  });

  it("starts one unit per attempt, on the host the key picks; a retry is already-running there", async () => {
    const fake = twoHosts();
    const provider = sshSystemdRun(optionsFor(fake));
    const first = await provider.summon.summon(request(), context());
    const again = await provider.summon.summon(request(), context());
    expect(first.status).toBe("started");
    expect(again).toEqual({
      status: "already-running",
      handles: (first as { handles: string[] }).handles,
    });
    const unit = unitName("shop", "emails", "smabc123");
    expect((first as { handles: string[] }).handles[0]).toStartWith(`${unit}@`);
    // Both calls went to one host.
    const calls = fake.calls();
    expect(new Set(calls.map((call) => `${call.host}:${call.port}`)).size).toBe(
      1,
    );
    // Many attempts spread over both hosts.
    for (let index = 0; index < 12; index++) {
      await provider.summon.summon(
        request({ id: `sm_${index}x`, dedupeKey: `sm${index}x` }),
        context(),
      );
    }
    expect(fake.units(`${HOST_A}:22`).length).toBeGreaterThan(0);
    expect(fake.units(`${HOST_B}:2222`).length).toBeGreaterThan(0);
  });

  it("names a shared unit by its group, readable in its description", async () => {
    const fake = twoHosts();
    const provider = sshSystemdRun(optionsFor(fake));
    const shared = request({ group: "media", queues: ["emails", "images"] });
    const answer = await provider.summon.summon(shared, context());
    const unit = unitName("shop", "media", "smabc123");
    expect((answer as { handles: string[] }).handles[0]).toStartWith(
      `${unit}@`,
    );
    expect(unit).not.toBe(unitName("shop", "emails", "smabc123"));
    const [state] = allUnits(fake);
    expect(state.description).toBe("bun-jobs shop group media (sm_abc123)");
  });

  it("keeps names that would collide apart, and short", () => {
    // "a-b" + "c" against "a" + "b-c": one string if joined by "-".
    expect(unitName("a-b", "c", "k")).not.toBe(unitName("a", "b-c", "k"));
    const long = unitName("n".repeat(200), "q".repeat(200), "k".repeat(64));
    expect(long).toMatch(/^bun-jobs-[a-z2-7]{32}$/);
  });

  it("quotes every argument so the remote shell reads it back whole", async () => {
    const words = [
      "plain",
      "",
      "it's",
      'a "b" $HOME `id` \\ ;|& $(id)',
      "--bun-jobs-summon-id=sm_1",
    ];
    const echoed = Bun.spawnSync([
      "/bin/sh",
      "-c",
      `printf '%s\\n' ${shellJoin(words)}`,
    ]);
    expect(echoed.stdout.toString().split("\n").slice(0, -1)).toEqual(words);
    expect(shellQuote("--bun-jobs-summon-queue=emails")).toBe(
      "--bun-jobs-summon-queue=emails",
    );
    // Through the fake host, an env value and the arguments arrive as sent.
    const fake = twoHosts();
    const provider = sshSystemdRun(optionsFor(fake));
    const env = { NOTE: `it's "quoted" $HOME; echo injected $(id)` };
    await provider.summon.summon(
      request({ env, argv: ["30", "a b"] }),
      context(),
    );
    const [state] = allUnits(fake);
    expect(state.env).toEqual(env);
    expect(state.command).toEqual(["/usr/bin/env", "/bin/sleep", "30", "a b"]);
  });

  it("passes maxLifetime as RuntimeMaxSec and a 10 s TimeoutStopSec", async () => {
    const fake = twoHosts();
    const provider = sshSystemdRun(optionsFor(fake));
    await provider.summon.summon(request({ maxLifetimeMs: 1_234 }), context());
    const [call] = fake.calls();
    expect(call.command).toContain("-p RuntimeMaxSec=1234ms");
    expect(call.command).toContain("-p TimeoutStopSec=10000ms");
    expect(call.command).toContain("-p KillSignal=SIGTERM");
    // A failed unit stays loaded with its result, for status().
    expect(call.command).not.toContain("--collect");
  });

  it("reads status per host in one call, and cancel stops the unit", async () => {
    const fake = twoHosts();
    const provider = sshSystemdRun(optionsFor(fake));
    const handles: string[] = [];
    for (const key of ["one", "two", "three", "four"]) {
      const answer = await provider.summon.summon(
        request({ id: `sm_${key}`, dedupeKey: `sm${key}` }),
        context(),
      );
      handles.push(...(answer as { handles: string[] }).handles);
    }
    const before = fake.calls().length;
    const statuses = await provider.summon.status!(handles, context());
    expect(statuses.map((one) => one.handle)).toEqual(handles);
    expect(
      statuses.every((one) => ["pending", "running"].includes(one.state)),
    ).toBe(true);
    const hostsUsed = new Set(handles.map((handle) => handle.split("@")[1]));
    expect(fake.calls().length - before).toBe(hostsUsed.size);
    await provider.summon.cancel!(handles, context());
    const after = await provider.summon.status!(handles, context());
    expect(after.every((one) => one.state === "exited")).toBe(true);
    // A second cancel finds nothing loaded, and is not an error.
    await provider.summon.cancel!(handles, context());
    const foreign = await provider.summon.status!(["not-ours"], context());
    expect(foreign[0].state).toBe("unknown");
  });

  const failures = [
    ["denied", "auth", "permission-denied"],
    ["refused", "transient", "refused"],
    ["timeout", "transient", "timeout"],
    ["resolve", "transient", "resolve"],
    ["dropped", "throttled", "dropped"],
    ["no-systemd", "misconfigured", "exit-127"],
  ] as const;
  for (const [fault, kind, code] of failures) {
    it(`maps ${fault} to a ${kind} ProviderError`, async () => {
      const fake = twoHosts();
      fake.edit(`${HOST_A}:22`, { fault });
      fake.edit(`${HOST_B}:2222`, { fault });
      const provider = sshSystemdRun(optionsFor(fake));
      const error = await provider.summon
        .summon(request(), context())
        .catch((thrown: unknown) => thrown);
      expect(error).toBeInstanceOf(ProviderError);
      expect((error as ProviderError).kind).toBe(kind);
      expect((error as ProviderError).platformCode).toBe(code);
      if (kind === "throttled") {
        expect((error as ProviderError).retryAfterMs).toBe(DROPPED_RETRY_MS);
      }
    });
  }

  it("runs nothing once the call is aborted", async () => {
    const fake = twoHosts();
    const provider = sshSystemdRun(optionsFor(fake));
    const controller = new AbortController();
    controller.abort(new Error("stop"));
    const error = await provider.summon
      .summon(request(), context(controller.signal))
      .catch((thrown: unknown) => thrown);
    expect((error as Error).message).toBe("stop");
    expect(fake.calls()).toEqual([]);
  });

  it("validate() checks each host, systemd there and lingering, starting nothing", async () => {
    const fake = twoHosts();
    fake.edit(`${HOST_B}:2222`, { linger: false });
    const provider = sshSystemdRun(optionsFor(fake));
    const checks = await provider.validate(context());
    expect(checks.map((one) => `${one.id}:${one.status}`)).toEqual([
      "ssh:pass",
      `host:${HOST_A}:pass`,
      `linger:${HOST_A}:pass`,
      `host:[${HOST_B}]:2222:pass`,
      `linger:[${HOST_B}]:2222:warn`,
    ]);
    expect(allUnits(fake)).toEqual([]);
    fake.edit(`${HOST_A}:22`, { fault: "denied" });
    const denied = await provider.validate(context());
    expect(denied[1]).toMatchObject({ id: `host:${HOST_A}`, status: "fail" });
    expect(denied[1].detail).toContain("refused the key");
  });

  it("refuses to build without an ssh client, and checks its hosts", () => {
    const fake = twoHosts();
    const path = process.env.PATH;
    process.env.PATH = "/nonexistent";
    try {
      const { ssh: _ssh, ...rest } = optionsFor(fake);
      expect(() => sshSystemdRun(rest)).toThrow(ConfigError);
      expect(() => sshSystemdRun(rest)).toThrow(/needs an ssh client/);
    } finally {
      process.env.PATH = path;
    }
    expect(() =>
      sshSystemdRun({
        ...optionsFor(fake),
        hosts: [
          { host: HOST_A, hostKey: FAKE_HOST_KEY },
          { host: HOST_A, hostKey: FAKE_HOST_KEY },
        ],
      }),
    ).toThrow(/listed twice/);
    expect(() =>
      sshSystemdRun({
        ...optionsFor(fake),
        hosts: [{ host: "-oProxyCommand=x", hostKey: FAKE_HOST_KEY }],
      }),
    ).toThrow(/host must be/);
  });

  it("describes itself without the key's path, and declares what it does", () => {
    const fake = twoHosts();
    const provider = sshSystemdRun(optionsFor(fake));
    expect(provider.describe()).toEqual({
      hosts: `${HOST_A}, [${HOST_B}]:2222`,
      user: "jobs",
      bun: "/usr/bin/env",
      entry: "/bin/sleep",
      multiplex: "false",
      forcedCommand: "false",
    });
    expect(provider.summon.capabilities).toMatchObject({
      style: "launch",
      dedupe: { kind: "name", maxLength: 64, charset: "a-z0-9" },
      passes: "argv",
      enforcesLifetime: true,
      maxLifetimeMs: null,
      maxCountPerCall: 1,
      shutdown: { signal: "SIGTERM", graceMs: 10_000 },
      isolation: { boundary: "none", perJob: false, egress: "open" },
    });
  });

  it("works behind the shipped bun-jobs-summon.sh as the key's forced command", async () => {
    const dir = mkdtempSync(join(tmpdir(), "bun-jobs-forced-"));
    try {
      const entry = join(dir, "worker.sh");
      writeFileSync(entry, "sleep 30\n");
      // The script as a user configures it: its four values, nothing else.
      const script = join(dir, "bun-jobs-summon.sh");
      writeFileSync(
        script,
        readFileSync(
          join(import.meta.dir, "../../../scripts/bun-jobs-summon.sh"),
          "utf8",
        )
          .replace('\nBUN=""\n', '\nBUN="/bin/sh"\n')
          .replace('\nENTRY=""\n', `\nENTRY="${entry}"\n`)
          .replace('\nWORKDIR=""\n', `\nWORKDIR="${dir}"\n`)
          .replace('\nENV_NAMES=""\n', '\nENV_NAMES="APP_ENV"\n'),
      );
      chmodSync(script, 0o755);
      const fake = fakeSshHost(
        { [`${HOST_A}:22`]: {} },
        { forcedCommand: script },
      );
      fakes.push(fake);
      const provider = sshSystemdRun({
        hosts: [{ host: HOST_A, hostKey: FAKE_HOST_KEY }],
        user: "jobs",
        identityFile: fake.identityFile,
        bun: "/bin/sh",
        entry,
        workingDirectory: dir,
        ssh: fake.ssh,
        forcedCommand: true,
      });
      const summonArgs = [
        "--bun-jobs-summon-id=sm_abc123",
        "--bun-jobs-summon-namespace=shop",
        "--bun-jobs-summon-queue=emails",
      ];
      const answer = await provider.summon.summon(
        request({ env: { APP_ENV: "production" }, argv: summonArgs }),
        context(),
      );
      expect(answer.status).toBe("started");
      const handles = (answer as { handles: string[] }).handles;
      const [state] = fake.units(`${HOST_A}:22`);
      expect(state?.command).toEqual(["/bin/sh", entry, ...summonArgs]);
      expect(state?.env).toEqual({ APP_ENV: "production" });
      expect(state?.cwd).toBe(dir);
      const again = await provider.summon.summon(
        request({ env: { APP_ENV: "production" }, argv: summonArgs }),
        context(),
      );
      expect(again.status).toBe("already-running");
      const [running] = await provider.summon.status!(handles, context());
      expect(["pending", "running"]).toContain(running?.state);
      await provider.summon.cancel!(handles, context());
      const [ended] = await provider.summon.status!(handles, context());
      expect(ended?.state).toBe("exited");
      const checks = await provider.validate(context());
      expect(checks.every((check) => check.status === "pass")).toBe(true);
      // A name the script does not list is refused on the host, exit 2.
      const refused = await provider.summon
        .summon(
          request({
            id: "sm_other",
            dedupeKey: "smother",
            env: { LD_PRELOAD: "/tmp/x.so" },
            argv: summonArgs,
          }),
          context(),
        )
        .catch((error: unknown) => error);
      expect((refused as ProviderError).kind).toBe("misconfigured");
      expect((refused as ProviderError).message).toContain(
        "bun-jobs-summon: refused: the environment variable LD_PRELOAD is not one this key allows",
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("with forcedCommand, refuses first what the script would refuse", async () => {
    const fake = twoHosts();
    const provider = sshSystemdRun({
      ...optionsFor(fake),
      forcedCommand: true,
    });
    const json = { SETTINGS: '{"region":"eu"}' };
    const preflight = provider.summon.preflight;
    expect(preflight).toBeDefined();
    expect(() => preflight?.(request({ env: json }))).toThrow(ConfigError);
    expect(() => preflight?.(request({ env: json }))).toThrow(
      /sshSystemdRun with forcedCommand: the env value of SETTINGS holds a character bun-jobs-summon\.sh refuses/,
    );
    expect(() =>
      preflight?.(request({ namespace: "shop#1", argv: [] })),
    ).toThrow(/the unit's description "bun-jobs shop#1 queue emails/);
    expect(() => preflight?.(request({ argv: ["30"] }))).toThrow(
      /the argument "30" is not one bun-jobs-summon\.sh takes/,
    );
    preflight?.(
      request({
        env: { REGION: "eu-west-1" },
        argv: ["--bun-jobs-summon-queue=emails"],
      }),
    );
    const error = await provider.summon
      .summon(request({ env: json }), context())
      .catch((thrown: unknown) => thrown);
    expect((error as ProviderError).kind).toBe("misconfigured");
    expect((error as ProviderError).platformCode).toBe("forced-command");
    expect(fake.calls()).toEqual([]);
    // Off, the same value is sent, quoted, and arrives whole.
    const plain = sshSystemdRun(optionsFor(fake));
    expect(plain.summon.preflight).toBeUndefined();
    await plain.summon.summon(request({ env: json }), context());
    expect(allUnits(fake)[0]?.env).toEqual(json);
  });
});
