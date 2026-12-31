import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import {
  chmod,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SummonRequest } from "../../lib/summon/index";
import type { SshSystemdRunConfig } from "../../lib/providers/ssh/systemd-run";
import { shellQuote, unitName } from "../../lib/providers/ssh/remote";
import {
  forcedCommandIssue,
  LINGER_COMMAND,
  showCommand,
  startCommand,
  stopCommand,
  VERSION_COMMAND,
} from "../../lib/providers/ssh/systemd-run";

/**
 * `scripts/bun-jobs-summon.sh`, the forced command for sshSystemdRun's key,
 * run under each POSIX shell found here (`sh`, `busybox sh`,
 * `bash --posix`) with SSH_ORIGINAL_COMMAND set as sshd sets it, and fake
 * `systemd-run`, `systemctl` and `loginctl` on PATH that record the words
 * they were given. Every command the summoner sends must reach them word
 * for word; anything else must exit 2 and reach nothing.
 *
 * The shipped file is run as it is (it refuses everything until its four
 * values are set), and as a copy that differs from it only in those four
 * lines, which a test checks.
 */

const SCRIPT = join(import.meta.dir, "../../scripts/bun-jobs-summon.sh");

/** The values the configured copy pins. */
const BUN = "/opt/bun/bin/bun";
const ENTRY = "/srv/app/worker.ts";
const WORKDIR = "/srv/app";
const ENV_NAMES = "APP_ENV REGION";

/** The configuration block as shipped, and as the copy sets it. */
const SHIPPED_BLOCK = [
  'BUN=""',
  'ENTRY=""',
  'WORKDIR=""',
  'ENV_NAMES=""',
] as const;
const CONFIGURED_BLOCK = [
  `BUN="${BUN}"`,
  `ENTRY="${ENTRY}"`,
  `WORKDIR="${WORKDIR}"`,
  `ENV_NAMES="${ENV_NAMES}"`,
] as const;

/** The shells to run the script under, those found on this machine. */
const SHELLS: { label: string; argv: string[] }[] = [
  { label: "sh", argv: ["sh"] },
  { label: "busybox sh", argv: ["busybox", "sh"] },
  { label: "bash --posix", argv: ["bash", "--posix"] },
].filter((shell) => Bun.which(shell.argv[0]) !== null);

/** The command line the summoner sends for these words. */
function line(words: readonly string[]): string {
  return words.map(shellQuote).join(" ");
}

/** A start as the summoner builds it, with parts replaceable. */
function start(
  parts: {
    unit?: string;
    description?: string;
    runtime?: string;
    workdir?: string | null;
    env?: [string, string][];
    bun?: string;
    entry?: string;
    args?: string[];
  } = {},
): string[] {
  const words = [
    "systemd-run",
    "--user",
    `--unit=${parts.unit ?? "bun-jobs-k5ba4qnhwrgi2ygvd7c3rspn2y"}`,
    `--description=${parts.description ?? "bun-jobs app queue emails (sm_k5ba4qnhwrgi2ygvd7c3rspn2y)"}`,
    "-p",
    `RuntimeMaxSec=${parts.runtime ?? "1200000ms"}`,
    "-p",
    "TimeoutStopSec=10000ms",
    "-p",
    "KillSignal=SIGTERM",
  ];
  if (parts.workdir !== null) {
    words.push(`--working-directory=${parts.workdir ?? WORKDIR}`);
  }
  for (const [name, value] of parts.env ?? [["APP_ENV", "production"]]) {
    words.push("-E", `${name}=${value}`);
  }
  words.push(
    "--",
    parts.bun ?? BUN,
    parts.entry ?? ENTRY,
    ...(parts.args ?? [
      "--bun-jobs-summon-id=sm_k5ba4qnhwrgi2ygvd7c3rspn2y",
      "--bun-jobs-summon-kind=ssh",
      "--bun-jobs-summon-namespace=app",
      "--bun-jobs-summon-queue=emails",
      "--bun-jobs-summon-queue=work.b_c-2",
      "--bun-jobs-summon-max-lifetime-ms=1200000",
    ]),
  );
  return words;
}

/** `${HOME}`, systemd's (and a shell's) variable expansion, built so no lint rule reads it as a template. */
const BRACED = ["$", "{HOME}"].join("");

const SHOW = [
  "systemctl",
  "--user",
  "show",
  "--property=LoadState,ActiveState,SubState,Result,ExecMainStatus",
];

let dir = "";
let bin = "";
let configured = "";
let record = "";

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "bun-jobs-summon-"));
  bin = join(dir, "bin");
  record = join(dir, "record");
  await Bun.write(join(bin, ".keep"), "");
  // Each fake writes its name and words, NUL-separated, and exits with
  // FAKE_EXIT (0 by default).
  for (const name of ["systemd-run", "systemctl", "loginctl"]) {
    const path = join(bin, name);
    await writeFile(
      path,
      `#!/bin/sh\nprintf '%s\\0' ${name} "$@" > "$FAKE_RECORD"\nexit "\${FAKE_EXIT:-0}"\n`,
    );
    await chmod(path, 0o755);
  }
  const shipped = await readFile(SCRIPT, "utf8");
  let copy = shipped;
  SHIPPED_BLOCK.forEach((from, index) => {
    copy = copy.replace(`\n${from}\n`, `\n${CONFIGURED_BLOCK[index]}\n`);
  });
  configured = join(dir, "configured.sh");
  await writeFile(configured, copy);
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** Runs `script` under `shell` with SSH_ORIGINAL_COMMAND set to `command`. */
async function run(
  shell: (typeof SHELLS)[number],
  script: string,
  command: string | undefined,
  exit = 0,
): Promise<{ code: number; stderr: string; ran: string[] | undefined }> {
  await rm(record, { force: true });
  const env: Record<string, string> = {
    PATH: `${bin}:/usr/bin:/bin`,
    FAKE_RECORD: record,
    FAKE_EXIT: String(exit),
  };
  if (command !== undefined) env.SSH_ORIGINAL_COMMAND = command;
  const child = Bun.spawn([...shell.argv, script], {
    env,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  const [code, stderr] = await Promise.all([
    child.exited,
    new Response(child.stderr).text(),
  ]);
  const file = Bun.file(record);
  const ran = (await file.exists())
    ? (await file.text()).split("\0").slice(0, -1)
    : undefined;
  return { code, stderr, ran };
}

it("ships in the package, executable, and finds a shell to run under", async () => {
  const manifest = (await Bun.file(
    join(import.meta.dir, "../../package.json"),
  ).json()) as { files: string[] };
  expect(manifest.files).toContain("scripts/bun-jobs-summon.sh");
  expect((await stat(SCRIPT)).mode & 0o111).toBe(0o111);
  expect(SHELLS.map((shell) => shell.label)).toContain("sh");
});

it("the configured copy differs from the shipped file only in its four values", async () => {
  const shipped = (await readFile(SCRIPT, "utf8")).split("\n");
  const copy = (await readFile(configured, "utf8")).split("\n");
  expect(copy).toHaveLength(shipped.length);
  const changed = shipped
    .map((text, index) => [text, copy[index]] as const)
    .filter(([from, to]) => from !== to);
  expect(changed).toEqual(
    SHIPPED_BLOCK.map((from, index) => [from, CONFIGURED_BLOCK[index]]),
  );
});

describe.each(SHELLS)("under $label", (shell) => {
  /** Expects `words`, as the summoner sends them, to run as they are. */
  async function runs(words: readonly string[], exit = 0): Promise<void> {
    const result = await run(shell, configured, line(words), exit);
    expect(result.stderr).toBe("");
    expect(result.ran).toEqual([...words]);
    expect(result.code).toBe(exit);
  }

  /** Expects `command` to be refused with `message`, running nothing. */
  async function refuses(
    command: string | undefined,
    message: string,
    script = configured,
  ): Promise<void> {
    const result = await run(shell, script, command);
    expect(result.ran, command).toBeUndefined();
    expect(result.code, command).toBe(2);
    expect(result.stderr, command).toBe(
      `bun-jobs-summon: refused: ${message}\n`,
    );
  }

  it("runs every command sshSystemdRun itself builds, word for word", async () => {
    const config: SshSystemdRunConfig = {
      hosts: [],
      user: "jobs",
      identityFile: "/run/secrets/key",
      bun: BUN,
      entry: ENTRY,
      workingDirectory: WORKDIR,
      multiplex: false,
      ssh: undefined,
      bootBudgetMs: 60_000,
      forcedCommand: true,
    };
    const request = {
      namespace: "app",
      queue: "emails",
      group: undefined,
      id: "sm_k5ba4qnhwrgi2ygvd7c3rspn2y",
      dedupeKey: "smk5ba4qnhwrgi2ygvd7c3rspn2y",
      count: 1,
      target: 1,
      env: { APP_ENV: "production", REGION: "eu-west-1" },
      argv: [
        "--bun-jobs-summon-id=sm_k5ba4qnhwrgi2ygvd7c3rspn2y",
        "--bun-jobs-summon-namespace=app",
        "--bun-jobs-summon-queue=emails",
      ],
      maxLifetimeMs: 1_200_000,
    } as unknown as SummonRequest;
    const unit = unitName("app", "emails", request.dedupeKey);
    for (const command of [
      startCommand(config, request, unit),
      startCommand({ ...config, workingDirectory: undefined }, request, unit),
      showCommand([unit]),
      showCommand([unit, unitName("app", "emails", "other")]),
      stopCommand(unit),
      VERSION_COMMAND,
      LINGER_COMMAND,
    ]) {
      // What a plain shell would run for the line: the script must agree.
      const plain = Bun.spawnSync(["sh", "-c", `printf '%s\\0' ${command}`]);
      const words = plain.stdout.toString().split("\0").slice(0, -1);
      const result = await run(shell, configured, command);
      expect(result.stderr, command).toBe("");
      expect(result.ran, command).toEqual(words);
    }
  });

  it("refuses with forcedCommand exactly what the script refuses", async () => {
    const config: SshSystemdRunConfig = {
      hosts: [],
      user: "jobs",
      identityFile: "/run/secrets/key",
      bun: BUN,
      entry: ENTRY,
      workingDirectory: WORKDIR,
      multiplex: false,
      ssh: undefined,
      bootBudgetMs: 60_000,
      forcedCommand: true,
    };
    const base = {
      namespace: "app",
      queue: "emails",
      group: undefined as string | undefined,
      id: "sm_k5ba4qnhwrgi2ygvd7c3rspn2y",
      dedupeKey: "smk5ba4qnhwrgi2ygvd7c3rspn2y",
      count: 1,
      target: 1,
      env: { APP_ENV: "production" } as Record<string, string>,
      argv: ["--bun-jobs-summon-queue=emails"],
      maxLifetimeMs: 1_200_000,
    };
    const odd = [
      "plain",
      "a b",
      "eu-west-1:x/y@z+w=v,u.t_s",
      "a(b)",
      "it's",
      'a"b',
      ["a", "$", "b"].join(""),
      "a%b",
      "a{b}",
      "a\\b",
      "a;b",
      "a|b",
      "a`b",
      "a\nb",
      "a~b",
      "a#b",
      "a*b",
      "é",
      "",
      "x".repeat(4097),
    ];
    const cases = [
      ...odd.map((value) => ({ ...base, env: { APP_ENV: value } })),
      ...odd
        .filter((name) => name !== "")
        .map((name) => ({ ...base, namespace: name.slice(0, 300) })),
      ...odd
        .filter((name) => name !== "")
        .map((name) => ({ ...base, group: name.slice(0, 300) })),
      ...odd.map((value) => ({
        ...base,
        argv: [`--bun-jobs-summon-queue=${value}`],
      })),
      { ...base, argv: ["--other"] },
      { ...base, maxLifetimeMs: 10 ** 13 },
    ];
    let accepted = 0;
    for (const request of cases) {
      const command = startCommand(
        config,
        request as unknown as SummonRequest,
        unitName(request.namespace, request.queue, request.dedupeKey),
      );
      const issue = forcedCommandIssue(config, request);
      const result = await run(shell, configured, command);
      // The summoner refuses first exactly what the host would refuse.
      expect(
        { refused: result.code === 2, ran: result.ran !== undefined },
        `${issue ?? "accepted"}: ${command.slice(0, 200)}`,
      ).toEqual({ refused: issue !== undefined, ran: issue === undefined });
      if (issue === undefined) accepted += 1;
    }
    // Both kinds are present, so neither side passes by refusing all.
    expect(accepted).toBeGreaterThan(8);
    expect(cases.length - accepted).toBeGreaterThan(30);
  });

  it("runs a start word for word: description, working directory and env quoted", async () => {
    await runs(
      start({
        env: [
          ["APP_ENV", "production"],
          ["REGION", "eu west/1"],
        ],
      }),
    );
  });

  it("runs a start with no working directory, env or summon arguments", async () => {
    await runs(start({ workdir: null, env: [], args: [] }));
  });

  it("runs systemctl show for several units, stop, --version and loginctl", async () => {
    await runs([...SHOW, "bun-jobs-abc.service"]);
    await runs([
      ...SHOW,
      "bun-jobs-abc.service",
      "bun-jobs-def234.service",
      "bun-jobs-k5ba4qnhwrgi2ygvd7c3rspn2y.service",
    ]);
    await runs(["systemctl", "--user", "stop", "bun-jobs-abc.service"]);
    await runs(["systemd-run", "--version"]);
    await runs(["loginctl", "show-user", "--property=Linger"]);
  });

  it("passes the command's exit status back", async () => {
    // systemctl stop answers 5 for a unit that is not loaded.
    await runs(["systemctl", "--user", "stop", "bun-jobs-abc.service"], 5);
  });

  it("refuses everything as shipped, until BUN and ENTRY are set", async () => {
    await refuses(
      line(["systemd-run", "--version"]),
      "BUN and ENTRY are not set: edit the top of this script",
      SCRIPT,
    );
  });

  it("refuses no command, another program and a shell", async () => {
    await refuses(
      undefined,
      "no command: this key only starts and follows bun-jobs units",
    );
    await refuses(
      "",
      "no command: this key only starts and follows bun-jobs units",
    );
    for (const command of [
      "sh",
      "rm -rf /",
      "bash -c id",
      "/usr/bin/systemd-run --version",
      "env systemd-run --version",
    ]) {
      await refuses(
        command,
        "only systemd-run, systemctl and loginctl run with this key",
      );
    }
  });

  it("refuses what a shell would read: separators, substitutions, globs and quotes", async () => {
    const odd = "a word holds a character this key does not take";
    for (const command of [
      "systemd-run --version;id",
      "systemd-run --version&&id",
      "systemd-run --version|id",
      "systemd-run --version$(id)",
      "systemd-run --version`id`",
      "systemd-run --version>/tmp/x",
      "systemd-run --version\nid",
      "systemd-run\t--version",
      "systemd-run *",
      "systemd-run ~",
      'systemd-run "--version"',
      "systemd-run \\--version",
    ]) {
      await refuses(command, odd);
    }
    await refuses("systemd-run '--version", "a quote is not closed");
    await refuses(
      "systemd-run '--ver'sion",
      "words must be separated by one space",
    );
    await refuses(
      "systemd-run  --version",
      "words must be separated by one space",
    );
    await refuses(
      "systemd-run --version ",
      "words must be separated by one space",
    );
    await refuses(
      " systemd-run --version",
      "words must be separated by one space",
    );
  });

  it("refuses a description or env value holding anything outside its set", async () => {
    const description =
      "the description holds a character this key does not take, or is too long";
    for (const text of [
      "a $HOME b",
      "%n",
      BRACED,
      "a\\b",
      "a*b",
      "new\nline",
      "x".repeat(257),
    ]) {
      await refuses(line(start({ description: text })), description);
    }
    const value =
      "the value of APP_ENV holds a character this key does not take, or is too long";
    for (const text of ["$PATH", BRACED, "%h", "a;b", "x".repeat(4097)]) {
      await refuses(line(start({ env: [["APP_ENV", text]] })), value);
    }
  });

  it("refuses a quote inside a quoted word, as the summoner writes one", async () => {
    // sshSystemdRun writes a quote as '\'', which ends the quoted word.
    for (const words of [
      start({ description: "it's" }),
      start({ env: [["APP_ENV", "a'b"]] }),
    ]) {
      await refuses(line(words), "words must be separated by one space");
    }
  });

  it("refuses an environment name not listed, whatever it is", async () => {
    for (const name of ["LD_PRELOAD", "BUN_OPTIONS", "NODE_OPTIONS", "PATH"]) {
      await refuses(
        line(start({ env: [[name, "x"]] })),
        `the environment variable ${name} is not one this key allows`,
      );
    }
    await refuses(line(start({ env: [["1X", "x"]] })), "-E must be NAME=value");
    await refuses(
      line([...start().slice(0, 11), "-E", "APP_ENV", "--", BUN, ENTRY]),
      "-E must be NAME=value",
    );
  });

  it("refuses another bun, entry or working directory", async () => {
    await refuses(
      line(start({ bun: "/usr/bin/python3" })),
      "the program is not the bun this key allows",
    );
    await refuses(
      line(start({ entry: "/tmp/evil.ts" })),
      "the entry is not the file this key allows",
    );
    await refuses(
      line(start({ workdir: "/tmp" })),
      "the working directory is not the one this key allows",
    );
    await refuses(
      line([
        ...start().slice(0, 11),
        `--working-directory=${WORKDIR}`,
        ...start().slice(10),
      ]),
      "the working directory is given twice",
    );
  });

  it("refuses arguments after the entry other than summon ones", async () => {
    await refuses(
      line(start({ args: ["--preload=/tmp/x.ts"] })),
      "after the entry, only --bun-jobs-summon- arguments",
    );
    for (const arg of [
      `--bun-jobs-summon-id=${BRACED}`,
      "--bun-jobs-summon-id=%n",
      "--bun-jobs-summon-id=a/b",
      "--bun-jobs-summon-",
    ]) {
      await refuses(
        line(start({ args: [arg] })),
        "a summon argument holds a character this key does not take",
      );
    }
  });

  it("refuses a start whose unit, order or properties differ", async () => {
    const unit = "the unit must be named bun-jobs-<key>";
    for (const name of [
      "bun-jobs-",
      "bun-jobs-ABC",
      "bun-jobs-abc1",
      "bun-jobs-../x",
      "other",
      `bun-jobs-${"a".repeat(65)}`,
    ]) {
      await refuses(line(start({ unit: name })), unit);
    }
    const words = start();
    // The summoner never sends --collect: a failed unit stays loaded, with
    // its result, for status().
    await refuses(
      line([...words.slice(0, 3), "--collect", ...words.slice(3)]),
      "systemd-run must pass --description",
    );
    await refuses(
      line(["systemd-run", "--unit=bun-jobs-abc", ...words.slice(3)]),
      "systemd-run must start a --user unit",
    );
    await refuses(
      line(start({ runtime: "infinity" })),
      "RuntimeMaxSec must be <n>ms",
    );
    await refuses(
      line(start({ runtime: "1000000000000ms" })),
      "RuntimeMaxSec must be <n>ms",
    );
    await refuses(
      line(
        words.map((word) =>
          word === "KillSignal=SIGTERM" ? "KillSignal=SIGKILL" : word,
        ),
      ),
      "the third property must be KillSignal=SIGTERM",
    );
    await refuses(
      line([
        ...words.slice(0, 4),
        ...words.slice(6, 8),
        ...words.slice(4, 6),
        ...words.slice(8),
      ]),
      "the first property must be RuntimeMaxSec",
    );
    await refuses(
      line([
        ...words.slice(0, 10),
        "-p",
        "ExecStartPre=/bin/id",
        ...words.slice(10),
      ]),
      "systemd-run takes --working-directory and -E here, then --",
    );
    await refuses(
      line(words.slice(0, words.indexOf(BUN) + 1)),
      "the command is not complete",
    );
    await refuses(
      line(["systemd-run", "--user", "--unit=bun-jobs-abc"]),
      "the command is not complete",
    );
  });

  it("refuses systemctl and loginctl beyond show, stop and Linger", async () => {
    await refuses(
      line(["systemctl", "show", "bun-jobs-abc.service"]),
      "systemctl must act on --user units",
    );
    for (const verb of [
      "start",
      "restart",
      "kill",
      "edit",
      "set-environment",
    ]) {
      await refuses(
        line(["systemctl", "--user", verb, "bun-jobs-abc.service"]),
        "systemctl may only show or stop",
      );
    }
    await refuses(
      line([
        "systemctl",
        "--user",
        "show",
        "--property=ExecStart",
        "bun-jobs-abc.service",
      ]),
      "systemctl show must ask for LoadState,ActiveState,SubState,Result,ExecMainStatus",
    );
    await refuses(
      line([...SHOW, "dbus.service"]),
      "systemctl may only show bun-jobs-<key>.service units",
    );
    await refuses(line(SHOW), "the command is not complete");
    await refuses(
      line(["systemctl", "--user", "stop", "sshd.service"]),
      "systemctl may only stop a bun-jobs-<key>.service unit",
    );
    await refuses(
      line([
        "systemctl",
        "--user",
        "stop",
        "bun-jobs-abc.service",
        "bun-jobs-def.service",
      ]),
      "the command has words after its end",
    );
    await refuses(
      line(["systemd-run", "--version", "--user"]),
      "the command has words after its end",
    );
    await refuses(
      line(["loginctl", "terminate-user", "jobs"]),
      "loginctl may only show-user",
    );
    await refuses(
      line(["loginctl", "show-user", "--property=Linger", "root"]),
      "the command has words after its end",
    );
  });

  it("refuses an overlong command", async () => {
    await refuses(
      line(
        start({
          args: Array.from(
            { length: 700 },
            () => "--bun-jobs-summon-queue=emails",
          ),
        }),
      ),
      "the command is longer than 16384 characters",
    );
  });
});

describe("its negative controls", () => {
  const shell = SHELLS[0];

  /** A copy of the configured script with `from` replaced by `to`. */
  async function planted(from: string, to: string): Promise<string> {
    const text = await readFile(configured, "utf8");
    expect(text.includes(from), from).toBe(true);
    const path = join(dir, `planted-${Bun.hash(from).toString(36)}.sh`);
    await writeFile(path, text.replace(from, to));
    return path;
  }

  it("a script that does not pin bun runs another program", async () => {
    const script = await planted('[ "$word" = "$BUN" ] ||', "true ||");
    const result = await run(
      shell,
      script,
      line(start({ bun: "/usr/bin/python3" })),
    );
    expect(result.code).toBe(0);
    expect(result.ran).toContain("/usr/bin/python3");
  });

  it("a script with no env list runs LD_PRELOAD", async () => {
    const script = await planted('env_allowed "$name" ||', "true ||");
    const result = await run(
      shell,
      script,
      line(start({ env: [["LD_PRELOAD", "/tmp/x.so"]] })),
    );
    expect(result.code).toBe(0);
    expect(result.ran).toContain("LD_PRELOAD=/tmp/x.so");
  });

  it("a script that splits on spaces alone breaks the quoted description", async () => {
    const script = await planted(
      `    "'"*)
      rest=\${rest#?}`,
      `    "'"NEVER*)
      rest=\${rest#?}`,
    );
    const result = await run(shell, script, line(start()));
    expect(result.code).toBe(2);
    expect(result.ran).toBeUndefined();
  });
});
