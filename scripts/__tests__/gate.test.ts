/**
 * The gate driver: its list, its tickets, its readers, and a whole run over
 * stub checks through a stub wrapper that records when each job starts and
 * ends, so the phases' order is asserted, not assumed.
 */
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import type { Check, GateOptions, HistoryRow } from "../gate";
import {
  exampleDirectories,
  formatResults,
  gateChecks,
  installNested,
  kindFromHistory,
  matches,
  nestedLockProjects,
  parseExports,
  parseGateArgs,
  planErrors,
  readCounts,
  readHistory,
  ROOT,
  runGate,
  serverEnvironments,
  SITE_PAGES_TIMEOUT_SECONDS,
  ticketFor,
  treeId,
} from "../gate";

// These start processes and git: on a busy machine (a load of 50 and more) a
// case takes longer than bun:test's 5 s default without anything being wrong.
setDefaultTimeout(60_000);

describe("the gate's list", () => {
  const checks = gateChecks(ROOT, "/scratch/matrix");
  const byName = new Map(checks.map((check) => [check.name, check]));

  test("names are unique and ticket-safe", () => {
    expect(byName.size).toBe(checks.length);
    for (const check of checks) expect(check.name).toMatch(/^[\w.-]+$/);
  });

  test("covers every package's suite and consumer-check, and every examples directory in both phases", () => {
    for (const name of [
      "auth",
      "cache",
      "client",
      "common",
      "contract",
      "create",
      "encryption",
      "i18n",
      "jobs",
      "nest",
      "security",
      "signatures",
      "sql",
      "ui",
    ]) {
      expect(byName.has(`test-${name}`), name).toBe(true);
      expect(byName.get(`cc-${name}`)?.parser, name).toBe("consumer");
    }
    for (const dir of exampleDirectories(ROOT)) {
      const slug = dir.replace(/^examples\//, "").replaceAll("/", "-");
      expect(byName.get(`examples-${slug}`)?.command).toEqual([
        "bun",
        "run-all.ts",
        "--phase",
        "pooled",
      ]);
      expect(byName.get(`alone-${slug}`)?.kind).toBe("alone");
    }
    expect(byName.get("examples-jobs-sqlite")?.env).toEqual({
      EXAMPLE_DRIVER: "sqlite",
    });
  });

  test("the site's pages have time for every page at the measured rate", async () => {
    // 6.4 s of wall time a page, measured by the gate's run of 2026-12-30;
    // the timeout keeps a margin of a quarter over that for the pages there
    // are now, so a site that outgrows it fails here, not in a gate's hour.
    const pages = (
      await Array.fromAsync(
        new Bun.Glob("**/*.mdx").scan(join(ROOT, "site/content")),
      )
    ).length;
    expect(byName.get("site-pages")).toMatchObject({
      kind: "latency",
      command: ["bun", "run", "pages"],
      timeoutSeconds: SITE_PAGES_TIMEOUT_SECONDS,
    });
    expect(SITE_PAGES_TIMEOUT_SECONDS).toBeGreaterThan(pages * 6.4 * 1.25);
  });

  test("jobs' database suite is the exclusive phase, with the servers", () => {
    expect(byName.get("test-jobs")).toMatchObject({
      kind: "exclusive",
      servers: "databases",
    });
    expect(checks.filter((check) => check.kind === "exclusive")).toHaveLength(
      1,
    );
  });

  test("the consumer-checks that pack @bunnery/ui run last, after every check that serves a UI", () => {
    const packing = checks.filter(
      (entry) => entry.name.startsWith("cc-") && entry.after !== undefined,
    );
    // @bunnery/ui's own, and @bunnery/common's, whose consumer installs it.
    expect(packing.map((entry) => entry.name).sort()).toEqual([
      "cc-common",
      "cc-ui",
    ]);
    const last = checks.slice(-packing.length);
    expect(last).toEqual(packing);
    for (const check of packing) {
      expect(check.kind).toBe("alone");
      for (const reader of [
        "test-ui",
        "seeded-ui-1",
        "examples-ui-jobs",
        "alone-ui-jobs",
        "playground-security",
      ])
        expect(
          check.after?.some((pattern) => matches(reader, [pattern])),
          `${check.name} after ${reader}`,
        ).toBe(true);
    }
    // The others wait for nothing, in the main phase.
    for (const check of checks.filter(
      (entry) => entry.name.startsWith("cc-") && entry.after === undefined,
    ))
      expect(check.kind, check.name).toBe("cpu");
  });

  test("the gate's own plan waits only for checks that run before", () => {
    expect(planErrors(checks)).toEqual([]);
  });

  test("the matrix copies go under the gate's own base, and each column is prepared first", () => {
    expect(byName.get("nest-11.2.7")?.prepare).toEqual([
      "bun",
      "scripts/nest-matrix.ts",
      "--dir",
      "/scratch/matrix/nest",
      "--prepare",
      "11.2.7",
    ]);
    expect(byName.get("better-auth-1.7.8")?.command).toContain(
      "/scratch/matrix/better-auth",
    );
  });
});

describe("a command shim", () => {
  /** The package jobs of a repository holding `@x/a` and the shim, given its manifest. */
  function packageJobs(shim: object): string[] {
    const root = mkdtempSync(join(tmpdir(), "gate-shim-"));
    try {
      for (const [dir, manifest] of [
        ["a", { name: "@x/a", exports: { ".": "./lib/index.ts" } }],
        ["create-x", shim],
      ] as const) {
        mkdirSync(join(root, "packages", dir), { recursive: true });
        writeFileSync(
          join(root, "packages", dir, "package.json"),
          JSON.stringify(manifest),
        );
      }
      return gateChecks(root, "/scratch/matrix")
        .map((check) => check.name)
        .filter((name) => /^(?:test|cc)-(?:a|create-x)$/.test(name))
        .sort();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }

  test("gets its suite and no consumer check", () => {
    expect(
      packageJobs({ name: "create-x", bin: { "create-x": "./lib/cli.ts" } }),
    ).toEqual(["cc-a", "test-a", "test-create-x"]);
  });

  test("gets a consumer check again once it has exports (negative control)", () => {
    expect(
      packageJobs({
        name: "create-x",
        bin: { "create-x": "./lib/cli.ts" },
        exports: { ".": "./lib/index.ts" },
      }),
    ).toEqual(["cc-a", "cc-create-x", "test-a", "test-create-x"]);
  });
});

describe("planErrors", () => {
  const check = (
    name: string,
    kind: Check["kind"],
    after?: string[],
  ): Check => ({
    name,
    kind,
    cwd: ".",
    command: ["true"],
    servers: "none",
    timeoutSeconds: 60,
    parser: "exit",
    ...(after ? { after } : {}),
  });

  test("an after in the same phase, or an earlier one, is fine", () => {
    expect(
      planErrors([
        check("lint", "light"),
        check("lat", "latency", ["lint"]),
        check("cpu", "cpu", ["lat"]),
        check("excl", "exclusive", ["cpu", "lint"]),
        check("alone-a", "alone", ["excl"]),
        check("alone-b", "alone", ["alone-a", "lat"]),
      ]),
    ).toEqual([]);
  });

  test("negative control: the plan that stalled, a main-phase check waiting for the alone phase", () => {
    expect(
      planErrors([
        check("alone-ui-jobs", "alone"),
        check("cc-ui", "cpu", ["test-ui", "alone-ui-*"]),
        check("test-ui", "latency"),
      ]),
    ).toEqual([
      "cc-ui: waits for alone-ui-jobs, which runs in a later phase (alone, after cpu)",
    ]);
  });

  test("refuses one after another later in a one-at-a-time phase, an unknown name and a light check's after", () => {
    expect(
      planErrors([
        check("alone-a", "alone", ["alone-b"]),
        check("alone-b", "alone"),
        check("cpu", "cpu", ["no-such-*"]),
        check("lint", "light", ["cpu"]),
      ]),
    ).toEqual([
      "alone-a: waits for alone-b, which runs after it in the alone phase, one at a time",
      "cpu: waits for no-such-*, which no check of the gate is",
      "lint: a light check runs at once, so it cannot wait for cpu",
    ]);
  });

  test("an --only plan may leave out what a check waits for, which the whole gate has", () => {
    const lat = check("lat", "latency");
    const cpu = check("cpu", "cpu", ["lat"]);
    expect(planErrors([cpu], [lat, cpu])).toEqual([]);
    expect(planErrors([cpu], [cpu])).toEqual([
      "cpu: waits for lat, which no check of the gate is",
    ]);
  });
});

describe("tickets", () => {
  test("carry the session, the check and the tree's first 8 characters, in the wrapper's characters", () => {
    expect(ticketFor("comb3", "nest-11.2.7", "0123456789abcdef")).toBe(
      "comb3-nest-11.2.7-01234567",
    );
    expect(ticketFor("a:b", "c d", "fedcba98")).toBe("a-b-c-d-fedcba98");
  });
});

describe("treeId", () => {
  let repo: string;
  const git = (...args: string[]) =>
    Bun.spawnSync({
      cmd: ["git", ...args],
      cwd: repo,
      stdout: "pipe",
      stderr: "pipe",
    })
      .stdout.toString()
      .trim();
  beforeAll(() => {
    repo = mkdtempSync(join(tmpdir(), "gate-tree-"));
    git("init", "-q");
    writeFileSync(join(repo, "a.txt"), "one\n");
    writeFileSync(join(repo, ".gitignore"), "ignored/\n");
    git("add", "-A");
    git(
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@example.com",
      "-c",
      "commit.gpgsign=false",
      "commit",
      "-qm",
      "base",
    );
  });
  afterAll(() => rmSync(repo, { recursive: true, force: true }));

  test("is the commit's tree on a clean checkout", () => {
    expect(treeId(repo)).toBe(git("rev-parse", "HEAD^{tree}"));
  });

  test("changes with an edit and with an untracked file, not with an ignored one, and leaves the index alone", () => {
    const clean = treeId(repo);
    Bun.spawnSync({ cmd: ["mkdir", "-p", join(repo, "ignored")] });
    writeFileSync(join(repo, "ignored", "x.txt"), "x\n");
    expect(treeId(repo)).toBe(clean);
    writeFileSync(join(repo, "new.txt"), "new\n");
    const untracked = treeId(repo);
    expect(untracked).not.toBe(clean);
    writeFileSync(join(repo, "a.txt"), "two\n");
    expect(treeId(repo)).not.toBe(untracked);
    expect(git("diff", "--cached", "--name-only")).toBe("");
    expect(git("status", "--porcelain")).toContain("?? new.txt");
  });
});

describe("kindFromHistory", () => {
  const row = (cores: number, exit = 0): HistoryRow => ({
    epoch: 1,
    key: "k",
    seconds: 100,
    exit,
    cores,
  });
  test("needs three successful runs, then reads their median cores", () => {
    expect(kindFromHistory("cpu", [row(0.3), row(0.4)])).toBe("cpu");
    expect(kindFromHistory("cpu", [row(0.3), row(0.4), row(9)])).toBe(
      "latency",
    );
    expect(kindFromHistory("latency", [row(9), row(8), row(0.4)])).toBe("cpu");
    expect(kindFromHistory("latency", [row(9, 1), row(8, 1), row(9, 1)])).toBe(
      "latency",
    );
    expect(kindFromHistory("exclusive", [row(0.1), row(0.1), row(0.1)])).toBe(
      "exclusive",
    );
  });

  test("reads the wrapper's history file, older lines without cores included", () => {
    const dir = mkdtempSync(join(tmpdir(), "gate-history-"));
    try {
      writeFileSync(
        join(dir, "h.tsv"),
        "100\tk1\t60\t0\n200\tk2\t30\t1\t45.5\t1.52\t3\t4\n# junk\n",
      );
      expect(readHistory(join(dir, "h.tsv"))).toEqual([
        { epoch: 100, key: "k1", seconds: 60, exit: 0, cores: undefined },
        { epoch: 200, key: "k2", seconds: 30, exit: 1, cores: 1.52 },
      ]);
      expect(readHistory(join(dir, "missing.tsv"))).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("readCounts", () => {
  test("bun test, with a failure as the negative control", () => {
    const ok =
      "\n 10 pass\n 2 skip\n 0 fail\nRan 12 tests across 3 files. [1.00s]\n";
    expect(readCounts("bun-test", ok)).toEqual({
      text: "10 pass, 0 fail, 2 skip",
      failed: false,
      found: true,
    });
    expect(
      readCounts("bun-test", ok.replace(" 0 fail", " 1 fail")).failed,
    ).toBe(true);
    expect(readCounts("bun-test", "crashed").found).toBe(false);
  });

  test("bun test: the suite's own summary, not a fixture run's printed inside its log", () => {
    // A test that runs `bun test` on a fixture prints that run's summary
    // first; the suite's comes last.
    const nested = [
      "scripts/__tests__/a.test.ts:",
      " 1 pass",
      " 1 fail",
      " 2 expect() calls",
      "Ran 2 tests across 2 files. [245.00ms]",
      "(pass) reads a fixture run",
      "(fail) something real",
      "",
      " 554 pass",
      " 1 fail",
      " 2317 expect() calls",
      "Ran 555 tests across 26 files. [61.74s]",
      "",
    ].join("\n");
    expect(readCounts("bun-test", nested)).toEqual({
      text: "554 pass, 1 fail, 0 skip",
      failed: true,
      found: true,
    });
    // Negative control: the nested run's counts alone are what the first
    // summary in the log says.
    expect(readCounts("bun-test", nested.split("(pass)")[0]).text).toBe(
      "1 pass, 1 fail, 0 skip",
    );
  });

  test("the seeded runs: jobs' and ui's total, and auth's two rows", () => {
    const sharded =
      "test-seeded: seed 42\n...\nshard  files  pass  fail  skip  wall     result\n    1     10    50     0     1  1m00s    ok\ntotal     20   100     0     3\n";
    expect(readCounts("seeded", sharded)).toEqual({
      text: "seed 42: 100 pass, 0 fail, 3 skip",
      failed: false,
      found: true,
    });
    expect(
      readCounts("seeded", sharded.replace("100     0", "100     2")).failed,
    ).toBe(true);
    expect(
      readCounts(
        "seeded",
        "randomized     36   421     0     0  1m34s    ok\nin order        4  1872     0     0  1m08s    ok\n",
      ).text,
    ).toBe("seed ?: 2293 pass, 0 fail, 0 skip");
  });

  test("examples, the matrix, and consumer-check's saved result", () => {
    expect(
      readCounts(
        "examples",
        "\n96 examples: 93 passed, 3 skipped, 0 failed (EXAMPLE_DRIVER=memory)\n",
      ).text,
    ).toBe("93 passed, 3 skipped, 0 failed");
    expect(
      readCounts("examples", "\n9 examples: 8 passed, 0 skipped, 1 failed\n")
        .failed,
    ).toBe(true);
    expect(
      readCounts("matrix", "1 version(s), 7 of 7 checks passed -> exit 0"),
    ).toEqual({ text: "7 of 7 checks passed", failed: false, found: true });
    expect(
      readCounts("matrix", "1 version(s), 6 of 7 checks passed -> exit 1")
        .failed,
    ).toBe(true);
    const dir = mkdtempSync(join(tmpdir(), "gate-cc-"));
    try {
      const saved = join(dir, "cc.json");
      writeFileSync(
        saved,
        JSON.stringify({
          typescript: "6.0.3",
          cells: [
            { key: "a", status: "OK" },
            { key: "b", status: "ANY" },
          ],
          runtime: { a: "ok" },
          leaks: [],
        }),
      );
      expect(readCounts("consumer", "", saved)).toEqual({
        text: "1/2 cells OK, 1/1 imports, 0 leaks",
        failed: true,
        found: true,
      });
      expect(readCounts("consumer", "", join(dir, "none.json")).found).toBe(
        false,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("the command line and the servers", () => {
  test("reads the approved flags and refuses others", () => {
    expect(
      parseGateArgs([
        "--only",
        "test-ui, cc-*",
        "--session",
        "comb3",
        "--dry-run",
      ]),
    ).toMatchObject({
      ok: true,
      args: {
        only: ["test-ui", "cc-*"],
        session: "comb3",
        dryRun: true,
        list: false,
      },
    });
    expect(parseGateArgs(["--session", "a:b"]).ok).toBe(false);
    expect(parseGateArgs(["--timings"]).ok).toBe(false);
    expect(parseGateArgs(["extra"]).ok).toBe(false);
  });

  test("the examples' URLs name the suites' servers", () => {
    const servers = serverEnvironments(
      parseExports(
        'export BUN_JOBS_TEST_REDIS_URL="redis://127.0.0.1:6379/9"\nexport BUN_CACHE_TEST_REDIS_URL=redis://x\nnoise\n',
      ),
    );
    expect(servers.examples).toEqual({
      EXAMPLE_REDIS_URL: "redis://127.0.0.1:6379/9",
    });
    expect(Object.keys(servers.databases).sort()).toEqual([
      "BUN_CACHE_TEST_REDIS_URL",
      "BUN_JOBS_TEST_REDIS_URL",
    ]);
  });

  test("--dry-run prints every check with its ticket and runs nothing", () => {
    const out = Bun.spawnSync({
      cmd: [
        process.execPath,
        join(ROOT, "scripts/gate.ts"),
        "--dry-run",
        "--only",
        "cc-sql,typecheck",
        "--session",
        "t",
      ],
      cwd: ROOT,
      stdout: "pipe",
    });
    expect(out.exitCode).toBe(0);
    const text = out.stdout.toString();
    expect(text).toMatch(
      /^cpu\s+cc-sql\s+t-cc-sql-[0-9a-f]{8}\s+cd \. && bun scripts\/consumer-check\.ts packages\/sql/m,
    );
    expect(text).toMatch(/^light\s+typecheck\s+\(direct\)/m);
  });
});

describe("runGate through a stub wrapper", () => {
  let dir: string;
  const events = () =>
    readFileSync(join(dir, "events.log"), "utf8").trim().split("\n");
  /**
   * A bun-test-shaped job that logs its start and end. With `meets`, it
   * first waits (10 s at most) until each of those jobs has started, so a
   * check that runs beside them is seen to, however slowly a loaded machine
   * starts processes; run one after another, it waits in vain and ends first.
   */
  const job = (
    name: string,
    ms: number,
    code = 0,
    meets: readonly string[] = [],
  ): string[] => [
    "bash",
    "-c",
    `echo "start ${name}" >> "$EVENTS"; for _ in $(seq 200); do ${meets.map((other) => `grep -qx "start ${other}" "$EVENTS" &&`).join(" ")} break; sleep 0.05; done; sleep ${ms / 1000}; echo "end ${name}" >> "$EVENTS"; printf ' 1 pass\\n 0 fail\\nRan 1 tests across 1 files.\\n'; exit ${code}`,
  ];
  const check = (
    name: string,
    kind: Check["kind"],
    ms: number,
    extra: Partial<Check> = {},
  ): Check => ({
    name,
    kind,
    cwd: ".",
    command: job(name, ms),
    servers: "none",
    timeoutSeconds: 60,
    parser: "bun-test",
    ...extra,
  });
  const options = (): GateOptions => ({
    root: dir,
    session: "t",
    tree: "abcdef0123",
    logDir: join(dir, "logs"),
    wrapper: join(dir, "wrapper.sh"),
    history: join(dir, "history.tsv"),
    servers: { databases: { DB_URL: "db://x" }, examples: {} },
    print: () => {},
  });

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "gate-run-"));
    // The stub: `--key` answers a key; otherwise it records the ticket, and a
    // ticket seen before answers as the real wrapper does, without running.
    writeFileSync(
      join(dir, "wrapper.sh"),
      `#!/bin/bash
if [ "$1" = --key ]; then shift; echo "stub: $*"; exit 0; fi
echo "ticket $HEAVY_TICKET exclusive=\${HEAVY_EXCLUSIVE:-0} db=\${DB_URL:-}" >> "${join("$DIR", "tickets.log")}"
if grep -qx "$HEAVY_TICKET" "$DIR/seen" 2>/dev/null; then echo "bunnery-heavy-run: ticket $HEAVY_TICKET finished with exit 0"; exit 0; fi
echo "$HEAVY_TICKET" >> "$DIR/seen"
exec "$@"
`,
    );
    chmodSync(join(dir, "wrapper.sh"), 0o755);
    process.env.EVENTS = join(dir, "events.log");
    process.env.DIR = dir;
  });
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
    delete process.env.EVENTS;
    delete process.env.DIR;
  });

  /** The latency checks wait for each other and the first CPU check to start. */
  const meets = ["lat-a", "lat-b", "cpu-1"];
  const checks: Check[] = [
    { ...check("lat-a", "latency", 600), command: job("lat-a", 600, 0, meets) },
    { ...check("lat-b", "latency", 600), command: job("lat-b", 600, 0, meets) },
    check("cpu-1", "cpu", 200),
    check("cpu-2", "cpu", 200),
    check("cpu-after", "cpu", 100, { after: ["lat-*"] }),
    check("excl", "exclusive", 100, { servers: "databases" }),
    check("alone-x", "alone", 100),
    { ...check("broken", "cpu", 50), command: job("broken", 50, 3) },
    check("light-1", "light", 50),
  ];

  test("runs the phases in order: latency at once, CPU one at a time, then exclusive, then alone", async () => {
    const results = await runGate(checks, options());
    const log = events();
    const at = (line: string) => log.indexOf(line);
    // Both latency checks start before either ends.
    expect(Math.max(at("start lat-a"), at("start lat-b"))).toBeLessThan(
      Math.min(at("end lat-a"), at("end lat-b")),
    );
    // The CPU checks never overlap each other.
    expect(at("end cpu-1")).toBeLessThan(at("start cpu-2"));
    // A CPU check starts while the latency ones run.
    expect(at("start cpu-1")).toBeLessThan(at("end lat-a"));
    // `after` holds, and the exclusive and alone phases follow everything.
    expect(at("start cpu-after")).toBeGreaterThan(
      Math.max(at("end lat-a"), at("end lat-b")),
    );
    const lastMain = Math.max(
      ...["lat-a", "lat-b", "cpu-1", "cpu-2", "cpu-after", "broken"].map(
        (name) => at(`end ${name}`),
      ),
    );
    expect(at("start excl")).toBeGreaterThan(lastMain);
    expect(at("start alone-x")).toBeGreaterThan(at("end excl"));
    // Light checks run directly, not through the wrapper.
    const tickets = readFileSync(join(dir, "tickets.log"), "utf8");
    expect(tickets).not.toContain("light-1");
    expect(tickets).toContain("ticket t-excl-abcdef01 exclusive=1 db=db://x");
    expect(tickets).toContain("ticket t-lat-a-abcdef01 exclusive=0 db=\n");

    const byName = new Map(
      results.map((result) => [result.check.name, result]),
    );
    expect(byName.get("lat-a")).toMatchObject({
      status: "pass",
      counts: { text: "1 pass, 0 fail, 0 skip" },
    });
    expect(byName.get("broken")).toMatchObject({ status: "FAIL", exitCode: 3 });
    expect(byName.get("light-1")?.status).toBe("pass");
    const { table, tsv } = formatResults(results, dir);
    expect(table.split("\n")[0]).toMatch(
      /^check\s+kind\s+status\s+wall\s+cores\s+counts\s+log$/,
    );
    expect(tsv).toContain("broken\tcpu\tFAIL\t");
  }, 60_000);

  test("an unchanged tree re-uses each finished check's result and keeps its log", async () => {
    rmSync(join(dir, "events.log"), { force: true });
    const results = await runGate(
      checks.filter((entry) => entry.name === "lat-a" || entry.name === "excl"),
      options(),
    );
    expect(results.map((result) => result.status)).toEqual([
      "reused-pass",
      "reused-pass",
    ]);
    expect(results[0]?.log).toBe(join(dir, "logs", "lat-a.log"));
    expect(results[0]?.counts.text).toBe("1 pass, 0 fail, 0 skip");
    expect(() => events()).toThrow();
  }, 30_000);

  test("the caller's HEAVY_EXCLUSIVE, HEAVY_MODE and HEAVY_RERUN do not reach the checks", async () => {
    const saved = { ...process.env };
    Object.assign(process.env, {
      HEAVY_EXCLUSIVE: "1",
      HEAVY_MODE: "exclusive",
      HEAVY_RERUN: "1",
    });
    try {
      rmSync(join(dir, "tickets.log"), { force: true });
      const results = await runGate([check("lat-a", "latency", 50)], {
        ...options(),
        tree: "77777777ee",
      });
      expect(results[0]?.status).toBe("pass");
      expect(readFileSync(join(dir, "tickets.log"), "utf8")).toBe(
        "ticket t-lat-a-77777777 exclusive=0 db=\n",
      );
    } finally {
      for (const name of ["HEAVY_EXCLUSIVE", "HEAVY_MODE", "HEAVY_RERUN"])
        if (saved[name] === undefined) delete process.env[name];
        else process.env[name] = saved[name];
    }
  }, 30_000);

  test("fails a check that waits for one that never comes, naming it, rather than waiting for ever", async () => {
    const lines: string[] = [];
    const results = await runGate(
      [
        check("lat-a", "latency", 50),
        // Waits for one that has not started yet: not a stall.
        check("cpu-late", "cpu", 50, { after: ["lat-a"] }),
        check("cpu-stuck", "cpu", 50, { after: ["alone-x"] }),
        check("lat-stuck", "latency", 50, { after: ["alone-x"] }),
        check("alone-x", "alone", 50),
      ],
      { ...options(), tree: "5151515151", print: (line) => lines.push(line) },
    );
    const byName = new Map(
      results.map((result) => [result.check.name, result]),
    );
    expect(byName.get("lat-a")?.status).toBe("pass");
    expect(byName.get("cpu-late")?.status).toBe("pass");
    expect(byName.get("alone-x")?.status).toBe("pass");
    for (const name of ["cpu-stuck", "lat-stuck"])
      expect(byName.get(name), name).toMatchObject({
        status: "FAIL",
        counts: {
          text: "never started: it waits for alone-x, and nothing that runs can finish them",
          failed: true,
        },
      });
    expect(lines.find((line) => line.includes("STALLED"))).toBe(
      "gate: STALLED: nothing is running and 2 check(s) wait for checks that will not finish: cpu-stuck (waits for alone-x); lat-stuck (waits for alone-x)",
    );
  }, 30_000);

  test("negative control: a changed tree gets new tickets and runs again", async () => {
    const results = await runGate([check("lat-a", "latency", 50)], {
      ...options(),
      tree: "99999999ff",
    });
    expect(results[0]?.status).toBe("pass");
    expect(results[0]?.ticket).toBe("t-lat-a-99999999");
    expect(events()).toContain("start lat-a");
  }, 30_000);
});

describe("the nested projects the gate installs first", () => {
  let dir: string;
  const git = (...args: string[]) =>
    Bun.spawnSync({ cmd: ["git", ...args], cwd: dir, stdout: "pipe" });
  /** A project at `path` with a `file:` dependency, its lock written by bun. */
  const project = (path: string) => {
    const at = join(dir, path);
    mkdirSync(join(at, "dep"), { recursive: true });
    writeFileSync(
      join(at, "dep", "package.json"),
      JSON.stringify({ name: "dep", version: "1.0.0" }),
    );
    writeFileSync(
      join(at, "package.json"),
      JSON.stringify({
        name: path.replaceAll("/", "-"),
        private: true,
        dependencies: { dep: "file:./dep" },
      }),
    );
    const made = Bun.spawnSync({
      cmd: [process.execPath, "install"],
      cwd: at,
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(made.exitCode, made.stderr.toString()).toBe(0);
  };

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "gate-locks-"));
    git("init", "-q");
    writeFileSync(join(dir, ".gitignore"), "ignored/\n");
    project("."); // the workspace's own: installed before the gate
    project("a");
    project("tools/b");
    project("docs/plans/x/evidence"); // a plan's evidence: no check reads it
    project("ignored/c"); // ignored by git
    mkdirSync(join(dir, "loose"));
    writeFileSync(join(dir, "loose", "bun.lock"), "{}"); // no package.json
    git("add", "-A");
    git(
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@example.com",
      "commit",
      "-qm",
      "x",
    );
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  test("are found from the tree, outside docs/, the root and ignored paths", () => {
    expect(nestedLockProjects(dir)).toEqual(["a", "tools/b"]);
  });

  test("include a new project before it is committed, with no list to edit", () => {
    project("new/one");
    try {
      expect(nestedLockProjects(dir)).toEqual(["a", "new/one", "tools/b"]);
    } finally {
      rmSync(join(dir, "new"), { recursive: true, force: true });
    }
  });

  test("are installed frozen, and a stale lock is reported with its log", async () => {
    project("stale");
    try {
      // The manifest moves on and the lock does not: a frozen install refuses.
      writeFileSync(
        join(dir, "stale", "package.json"),
        JSON.stringify({ name: "stale", private: true, dependencies: {} }),
      );
      const lines: string[] = [];
      const failed = await installNested(dir, join(dir, "logs"), (line) =>
        lines.push(line),
      );
      expect(failed.map((entry) => entry.dir)).toEqual(["stale"]);
      expect(readFileSync(failed[0].log, "utf8")).toContain("frozen");
      expect(lines).toEqual([
        "gate: installed 2 nested projects frozen, 1 failed",
      ]);
    } finally {
      rmSync(join(dir, "stale"), { recursive: true, force: true });
    }
  });

  test("cover every bun.lock in this repository outside docs/", () => {
    // Found another way, by walking the directories, so that a hand list in
    // place of the discovery fails here once a project is added.
    const onDisk = [
      ...new Bun.Glob("**/bun.lock").scanSync({ cwd: ROOT, onlyFiles: true }),
    ]
      .filter(
        (path) =>
          !path.split("/").includes("node_modules") &&
          !path.startsWith("docs/") &&
          path !== "bun.lock" &&
          !Bun.spawnSync({
            cmd: ["git", "check-ignore", "-q", path],
            cwd: ROOT,
          }).success,
      )
      .map((path) => dirname(path));
    const found = nestedLockProjects(ROOT);
    expect(onDisk.filter((path) => !found.includes(path))).toEqual([]);
    expect(found.length).toBeGreaterThanOrEqual(16);
  });
});
