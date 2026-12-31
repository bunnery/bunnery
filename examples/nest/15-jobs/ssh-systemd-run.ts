/**
 * `sshSystemdRun` in Nest, asserted: a queue registered with an SSH
 * summoner starts one systemd user service on a host for a waiting job,
 * over a pinned host key, and a policy the host's forced command would
 * refuse stops the module from starting.
 *
 * ```bash
 * cd examples/nest && bun 15-jobs/ssh-systemd-run.ts
 * ```
 *
 * `registerQueue({ name, summon: { summoner: sshSystemdRun({ … }) } })`
 * builds the queue's summon controller when the module starts. What is
 * checked:
 *
 * - A job waiting, and a forced check through `@InjectSummonController`,
 *   make one `ssh` call with strict host-key checking, whose remote
 *   command is `systemd-run --user --unit=bun-jobs-…`, the policy's env as
 *   `-E`, then `bun`, the entry and the summon arguments.
 * - With `forcedCommand: true`, a policy whose env holds JSON: the module
 *   does not start, since the host's `bun-jobs-summon.sh` refuses quotes
 *   and braces, and nothing is sent.
 *
 * The other use cases (the host spread, a retry deduped, a failed unit,
 * the lifetime, `multiplex`, the shipped script, `validate()`) are the
 * plain example `examples/jobs/02-queues/ssh-systemd-run.ts`.
 *
 * Nothing reaches a host: the `ssh` option points at a stand-in client
 * that records its arguments and starts nothing. The keys are
 * placeholders. Every trigger is off. Decorators on parameters need the
 * working directory's `tsconfig.json` (oven-sh/bun#28605): run this from
 * `examples/nest`.
 */
import type { SummonController, SummonPolicy } from "@bunnery/jobs";
import type { Type } from "@nestjs/common";
import { existsSync, readFileSync } from "node:fs";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BunQueue } from "@bunnery/jobs";
import { sshSystemdRun } from "@bunnery/jobs/providers/ssh";
import {
  BunJobsModule,
  InjectQueue,
  InjectSummonController,
} from "@bunnery/nest/jobs";
import { Injectable, Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import "reflect-metadata";

title("sshSystemdRun in Nest: a systemd user service per summoned worker");

/** A placeholder host key, shaped like an Ed25519 one; no real key. */
const HOST_KEY =
  "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIPlaceholderHostKeyForExamplesOnly00000";

const dir = await mkdtemp(join(tmpdir(), "bun-nest-ssh-systemd-run-"));
/** Where the stand-in client writes each call, its arguments one per line. */
const CALLS = join(dir, "calls.log");
// A stand-in `ssh` client: it records its arguments and answers 0, as
// systemd-run does once a unit is started.
const SSH = join(dir, "ssh");
await writeFile(
  SSH,
  `#!/bin/sh\nfor word in "$@"; do printf '%s\\n' "$word"; done >> ${JSON.stringify(CALLS)}\nprintf '%s\\n' '--end--' >> ${JSON.stringify(CALLS)}\n`,
);
await chmod(SSH, 0o755);
const IDENTITY = join(dir, "id_ed25519");
await writeFile(IDENTITY, "placeholder-not-a-key\n", { mode: 0o600 });

/** Each call the stand-in received, as its argument list. */
function calls(): string[][] {
  if (!existsSync(CALLS)) return [];
  return readFileSync(CALLS, "utf8")
    .split("--end--\n")
    .filter((call) => call !== "")
    .map((call) => call.split("\n").filter((word) => word !== ""));
}

/** The options every summoner here shares. */
const OPTIONS = {
  hosts: [{ host: "worker-1.example.com", hostKey: HOST_KEY }],
  user: "jobs",
  identityFile: IDENTITY,
  bun: "/usr/local/bin/bun",
  entry: "/srv/app/worker.ts",
  ssh: SSH,
};

/** Every trigger off: nothing summons on its own. */
const QUIET = { onAdd: false, events: false, poll: false } as const;

/** Holds what the module injects. */
@Injectable()
class Ops {
  constructor(
    @InjectSummonController("emails") readonly controller: SummonController,
    @InjectQueue("emails") readonly queue: BunQueue,
  ) {}
}

// Summoning needs a backend another process can reach: a SQLite file.
const driver = {
  type: "sql" as const,
  url: `sqlite://${join(dir, "jobs.db")}`,
};

/** An application whose queue `emails` summons with `policy`. */
function appWith(
  label: string,
  policy: Omit<SummonPolicy, "triggers">,
): Type<unknown> {
  @Module({
    imports: [
      BunJobsModule.forRoot({
        namespace: `examples-nest-ssh-${label}`,
        driver,
        logger: false,
      }),
      BunJobsModule.registerQueue({
        name: "emails",
        summon: { ...policy, triggers: QUIET },
      }),
    ],
    providers: [Ops],
  })
  class AppModule {}
  return AppModule;
}

/** Boots `module` quietly. */
function boot(module: Type<unknown>) {
  return NestFactory.createApplicationContext(module, {
    logger: false,
    abortOnError: false,
  });
}

try {
  /* ------------------------------------------------------------------ */
  step("A waiting job starts one unit over SSH, the host key pinned");

  const app = await boot(
    appWith("start", {
      summoner: sshSystemdRun(OPTIONS),
      env: { APP_ENV: "production" },
      maxLifetime: 1_200_000,
    }),
  );
  try {
    const ops = app.get(Ops);
    await ops.queue.add("welcome", { to: "ada@example.com" });
    const result = await ops.controller.check({ force: true });
    checkEqual(
      "the attempt started",
      result.action === "summoned" ? result.outcome : result.action,
      "started",
    );
  } finally {
    await app.close();
  }
  const [call] = calls();
  checkEqual("one ssh call", calls().length, 1);
  check(
    "with strict host-key checking",
    call?.includes("StrictHostKeyChecking=yes") === true &&
      call.includes("GlobalKnownHostsFile=/dev/null"),
    call,
  );
  const command = call?.at(-1) ?? "";
  show("remote command", `${command.slice(0, 72)} …`);
  check(
    "systemd-run --user, the unit bun-jobs- and a hash",
    /^systemd-run --user --unit=bun-jobs-[a-z2-7]{32} /.test(command),
    command,
  );
  check(
    "the lifetime as RuntimeMaxSec, the env as -E",
    command.includes("-p RuntimeMaxSec=1200000ms") &&
      command.includes("-E APP_ENV=production"),
    command,
  );
  check(
    "then bun, the entry and the summon arguments",
    / -- \/usr\/local\/bin\/bun \/srv\/app\/worker\.ts --bun-jobs-summon-/.test(
      command,
    ),
    command,
  );

  /* ------------------------------------------------------------------ */
  step("forcedCommand with a JSON env: the module does not start");

  let refused: unknown;
  try {
    const failing = await boot(
      appWith("forced", {
        summoner: sshSystemdRun({ ...OPTIONS, forcedCommand: true }),
        env: { SETTINGS: '{"region":"eu"}' },
        maxLifetime: 1_200_000,
      }),
    );
    await failing.close();
  } catch (error) {
    refused = error;
  }
  check(
    "refused, naming the value and the script",
    refused instanceof Error &&
      refused.message.includes(
        "the env value of SETTINGS holds a character bun-jobs-summon.sh refuses",
      ),
    refused,
  );
  checkEqual("still one ssh call", calls().length, 1);
} finally {
  await rm(dir, { recursive: true, force: true });
}

summary();
