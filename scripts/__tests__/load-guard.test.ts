/**
 * The load guard on every timings writer: `test:timings`
 * (`scripts/test-timings.ts`), `test:seeded --update-timings` and
 * `run-all.ts --update-timings` wait for the 1-minute load to fall to the
 * core count before measuring, and write only when the load at the end, less
 * the run's own cores, is at or under it too. Each writer runs over a fixture
 * with a fake load: a quiet one writes (the control); a load that stays high
 * measures nothing, and a busy end writes nothing; both exit 75 and say why.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, test } from "bun:test";
import type { LoadSource } from "../load-guard";
import { LOAD_REFUSED, loadVerdict, waitForQuiet } from "../load-guard";
import {
  readTestScript,
  refreshTimings,
  suiteTestRoots,
  testRootsOf,
  underRoots,
} from "../test-timings";

const ROOT = join(import.meta.dir, "..", "..");
const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

/** Writes files under a fresh root. */
function tree(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "load-guard-"));
  roots.push(root);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, dirname(path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

/** A fake load that answers `start` first and `end` after, waiting at most 200 ms. */
const fakeLoad = (start: number, end: number): LoadSource => {
  let calls = 0;
  return {
    load: () => (calls++ === 0 ? start : end),
    cores: 16,
    waitMs: 200,
    pollMs: 20,
  };
};

/** The same for a child process, read from its environment. */
const CHILD_LOAD = `{ load: (() => { let n = 0; return () => Number(n++ === 0 ? process.env.FAKE_START : process.env.FAKE_END); })(), cores: 16, waitMs: 200, pollMs: 20 }`;

async function spawn(
  cmd: string[],
  cwd: string,
  start: number,
  end: number,
): Promise<{ code: number; out: string }> {
  const child = Bun.spawn({
    cmd,
    cwd,
    env: { ...process.env, FAKE_START: String(start), FAKE_END: String(end) },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { code, out: out + err };
}

const PASSING = `import { expect, test } from "bun:test";\ntest("one", () => expect(1).toBe(1));\n`;
/** A passing test that leaves a `ran` file beside the suite, so a test can tell it ran. */
const MARKING = `import { writeFileSync } from "node:fs";\nimport { join } from "node:path";\nimport { expect, test } from "bun:test";\nwriteFileSync(join(import.meta.dir, "..", "ran"), "");\ntest("one", () => expect(1).toBe(1));\n`;
/** The quiet control's message: the readings, the run's own share, and no refusal. */
const QUIET =
  /the 1-minute load was 2\.0 at the start and 3\.0 at the end( \(\d+\.\d of it this run's own\))?, on 16 cores$/m;

describe("loadVerdict", () => {
  test("allows a load up to the core count, at both readings", () => {
    expect(loadVerdict("x", 16, 16, 16).ok).toBe(true);
    expect(loadVerdict("x", 3.2, 4.1, 16).message).toBe(
      "x: the 1-minute load was 3.2 at the start and 4.1 at the end, on 16 cores",
    );
  });

  test("refuses a busy start or a busy end, saying so", () => {
    const start = loadVerdict("x", 16.1, 2, 16);
    expect(start.ok).toBe(false);
    expect(start.message).toStartWith(
      "x not written: the 1-minute load was 16.1 at the start and 2.0 at the end, on 16 cores.",
    );
    expect(start.message).toContain("HEAVY_EXCLUSIVE=1");
    expect(loadVerdict("x", 2, 40, 16).ok).toBe(false);
  });

  test("takes the run's own cores off the end reading, and says so", () => {
    const own = loadVerdict("x", 2, 30, 16, 16);
    expect(own.ok).toBe(true);
    expect(own.message).toBe(
      "x: the 1-minute load was 2.0 at the start and 30.0 at the end (16.0 of it this run's own), on 16 cores",
    );
    expect(loadVerdict("x", 2, 30, 16, 13).ok).toBe(false);
  });
});

describe("waitForQuiet", () => {
  test("waits for the load to fall, saying so once, and starts from it", async () => {
    const readings = [40, 30, 20, 10];
    const lines: string[] = [];
    const quiet = await waitForQuiet(
      "x",
      {
        load: () => readings.shift() ?? 10,
        cores: 16,
        waitMs: 5000,
        pollMs: 5,
      },
      (line) => lines.push(line),
    );
    expect(quiet).toEqual({ ok: true, start: 10 });
    expect(lines).toEqual([
      "x: waiting for the 1-minute load (40.0) to fall to the 16 cores before measuring",
    ]);
  });

  test("refuses when it stays over the core count", async () => {
    const quiet = await waitForQuiet(
      "x",
      { load: () => 40, cores: 16, waitMs: 50, pollMs: 5 },
      () => {},
    );
    expect(quiet.ok).toBe(false);
    if (!quiet.ok)
      expect(quiet.message).toStartWith(
        "x not measured: the 1-minute load stayed over the 16 cores for 0 min (40.0 now).",
      );
  });
});

describe("test:timings (scripts/test-timings.ts)", () => {
  const suite = () =>
    tree({
      "package.json": "{}\n",
      "tsconfig.json": `${JSON.stringify({ compilerOptions: { typeRoots: [join(ROOT, "node_modules", "@types")], types: ["bun"] } })}\n`,
      "__tests__/one.test.ts": MARKING,
      "__tests__/two.test.ts": PASSING.replace('"one"', '"two"'),
      // The committed file, whose content a refused refresh keeps.
      "bun-timings.json": `${JSON.stringify({ version: 1, files: { "__tests__/old.test.ts": 1 } })}\n`,
    });
  const lines: string[] = [];
  const print = (line: string) => lines.push(line);
  const timingsOf = (cwd: string) => join(cwd, "bun-timings.json");

  test("the control: a quiet machine writes the suite's timings, keyed relative to it", async () => {
    const cwd = suite();
    lines.length = 0;
    expect(
      await refreshTimings({ cwd, loadSource: fakeLoad(2, 3), print }),
    ).toBe(0);
    const written = JSON.parse(readFileSync(timingsOf(cwd), "utf8")) as {
      files: Record<string, number>;
    };
    expect(Object.keys(written.files).sort()).toEqual([
      "__tests__/one.test.ts",
      "__tests__/two.test.ts",
    ]);
    expect(lines.join("\n")).toMatch(QUIET);
    expect(lines.at(-1)).toBe(`test-timings: wrote ${timingsOf(cwd)}`);
  }, 60_000);

  test("a load that stays high measures nothing, runs nothing and exits 75", async () => {
    const cwd = suite();
    const before = readFileSync(timingsOf(cwd), "utf8");
    lines.length = 0;
    expect(
      await refreshTimings({ cwd, loadSource: fakeLoad(40, 40), print }),
    ).toBe(LOAD_REFUSED);
    expect(readFileSync(timingsOf(cwd), "utf8")).toBe(before);
    expect(existsSync(join(cwd, "ran")), "the suite ran").toBe(false);
    expect(lines.join("\n")).toContain(
      `test-timings: ${timingsOf(cwd)} not measured: the 1-minute load stayed over the 16 cores`,
    );
  }, 60_000);

  test("a busy end writes nothing and exits 75", async () => {
    const cwd = suite();
    const before = readFileSync(timingsOf(cwd), "utf8");
    lines.length = 0;
    expect(
      await refreshTimings({ cwd, loadSource: fakeLoad(2, 40), print }),
    ).toBe(LOAD_REFUSED);
    expect(readFileSync(timingsOf(cwd), "utf8")).toBe(before);
    expect(existsSync(join(cwd, "ran")), "the suite ran").toBe(true);
    expect(lines.join("\n")).toContain(
      `test-timings: ${timingsOf(cwd)} not written: the 1-minute load was 2.0 at the start and 40.0 at the end`,
    );
  }, 60_000);

  test("it runs only the paths the suite's test script names", async () => {
    // As @bunnery/create: a template below the package carries a test file
    // that `bun run test` (`… ./__tests__`) never runs, and that fails here.
    const cwd = suite();
    writeFileSync(
      join(cwd, "package.json"),
      `${JSON.stringify({ scripts: { test: "bun test --check --parallel --timings=bun-timings.json ./__tests__" } })}\n`,
    );
    mkdirSync(join(cwd, "templates", "app", "test"), { recursive: true });
    writeFileSync(
      join(cwd, "templates", "app", "test", "app.test.ts"),
      PASSING.replace("toBe(1)", "toBe(2)"),
    );
    lines.length = 0;
    expect(
      await refreshTimings({ cwd, loadSource: fakeLoad(2, 3), print }),
    ).toBe(0);
    const written = JSON.parse(readFileSync(timingsOf(cwd), "utf8")) as {
      files: Record<string, number>;
    };
    expect(Object.keys(written.files).sort()).toEqual([
      "__tests__/one.test.ts",
      "__tests__/two.test.ts",
    ]);
    // Negative control: with no path in the script the whole directory
    // runs, the template's failing test with it, and nothing is written.
    writeFileSync(join(cwd, "package.json"), "{}\n");
    const before = readFileSync(timingsOf(cwd), "utf8");
    expect(
      await refreshTimings({ cwd, loadSource: fakeLoad(2, 2), print }),
    ).toBe(1);
    expect(readFileSync(timingsOf(cwd), "utf8")).toBe(before);
  }, 60_000);

  test("failing tests keep their exit status and write nothing", async () => {
    const cwd = suite();
    writeFileSync(
      join(cwd, "__tests__/two.test.ts"),
      PASSING.replace("toBe(1)", "toBe(2)"),
    );
    const before = readFileSync(timingsOf(cwd), "utf8");
    expect(
      await refreshTimings({ cwd, loadSource: fakeLoad(2, 2), print }),
    ).toBe(1);
    expect(readFileSync(timingsOf(cwd), "utf8")).toBe(before);
  }, 60_000);
});

describe("test:seeded --update-timings", () => {
  const suite = () => {
    const root = tree({
      "a.test.ts": PASSING,
      "b.test.ts": PASSING.replace('"one"', '"two"'),
    });
    writeFileSync(
      join(root, "driver.ts"),
      `import { runSeeded } from ${JSON.stringify(join(ROOT, "scripts", "seeded-shards.ts"))};
process.exit(await runSeeded({ root: import.meta.dir, packageDir: "packages/fixture", defaultShards: 2, checkProjects: [], logPrefix: "fixture" }, process.argv.slice(2), ${CHILD_LOAD}));
`,
    );
    return root;
  };
  const args = (root: string) => [
    process.execPath,
    join(root, "driver.ts"),
    "--seed",
    "1",
    "--log-dir",
    join(root, "logs"),
    "--update-timings",
  ];

  test("the control: a quiet machine writes the seeded timings", async () => {
    const root = suite();
    const { code, out } = await spawn(args(root), root, 2, 3);
    expect(code, out).toBe(0);
    expect(existsSync(join(root, "bun-timings.seeded.json"))).toBe(true);
    expect(out).toMatch(QUIET);
  }, 60_000);

  test("a busy end writes nothing and exits 75", async () => {
    const root = suite();
    const { code, out } = await spawn(args(root), root, 2, 40);
    expect(code, out).toBe(LOAD_REFUSED);
    expect(existsSync(join(root, "bun-timings.seeded.json"))).toBe(false);
    expect(out).toContain(
      "bun-timings.seeded.json not written: the 1-minute load was 2.0 at the start and 40.0 at the end",
    );
  }, 60_000);

  test("a load that stays high starts no shard and exits 75", async () => {
    const root = suite();
    const { code, out } = await spawn(args(root), root, 40, 40);
    expect(code, out).toBe(LOAD_REFUSED);
    expect(out).toContain(
      "bun-timings.seeded.json not measured: the 1-minute load stayed over the 16 cores",
    );
    expect(existsSync(join(root, "logs", "shard-1.log"))).toBe(false);
  }, 60_000);
});

describe("run-all.ts --update-timings", () => {
  const directory = () => {
    const root = tree({
      "01-a/one.ts": 'console.log("one");\n',
      "01-a/two.ts": 'console.log("two");\n',
    });
    writeFileSync(
      join(root, "run-all.ts"),
      `import { runExamples } from ${JSON.stringify(join(ROOT, "scripts", "examples-runner.ts"))};
process.exit(await runExamples({ root: import.meta.dir, defaultJobs: 2, runAlone: [], exclude: [], timeoutMs: 30_000 }, process.argv.slice(2), ${CHILD_LOAD}));
`,
    );
    return root;
  };
  const args = (root: string) => [
    process.execPath,
    join(root, "run-all.ts"),
    "--update-timings",
  ];

  test("the control: a quiet machine writes example-timings.json", async () => {
    const root = directory();
    const { code, out } = await spawn(args(root), root, 2, 3);
    expect(code, out).toBe(0);
    expect(out).toMatch(QUIET);
    expect(
      Object.keys(
        (
          JSON.parse(
            readFileSync(join(root, "example-timings.json"), "utf8"),
          ) as { files: object }
        ).files,
      ).sort(),
    ).toEqual(["01-a/one.ts", "01-a/two.ts"]);
  }, 60_000);

  test("a busy end writes nothing and exits 75", async () => {
    const root = directory();
    const { code, out } = await spawn(args(root), root, 2, 40);
    expect(code, out).toBe(LOAD_REFUSED);
    expect(existsSync(join(root, "example-timings.json"))).toBe(false);
    expect(out).toContain(
      "run-all: example-timings.json not written: the 1-minute load was 2.0 at the start and 40.0 at the end",
    );
  }, 60_000);

  test("a load that stays high runs no example and exits 75", async () => {
    const root = directory();
    const { code, out } = await spawn(args(root), root, 40, 40);
    expect(code, out).toBe(LOAD_REFUSED);
    expect(existsSync(join(root, "example-timings.json"))).toBe(false);
    expect(out).toContain(
      "run-all: example-timings.json not measured: the 1-minute load stayed over the 16 cores",
    );
    expect(out, "no example ran").not.toContain("examples:");
  }, 60_000);
});

describe("a suite's test roots", () => {
  test("are the path arguments of its `bun test` command", () => {
    expect(
      testRootsOf(
        "bun test --check --parallel --timings=bun-timings.json ./__tests__",
      ),
    ).toEqual(["__tests__"]);
    expect(testRootsOf("bun test --check ./__tests__/ ./e2e")).toEqual([
      "__tests__",
      "e2e",
    ]);
    // A name filter is not a path, and the command ends at `&&`.
    expect(
      testRootsOf("bun test summon && bun test ./other --timeout=5000"),
    ).toEqual([]);
    expect(testRootsOf("cd scripts && bun test ./__tests__ | cat")).toEqual([
      "__tests__",
    ]);
    // Negative control: none named, the whole directory.
    expect(
      testRootsOf("bun test --check --parallel --timings=bun-timings.json"),
    ).toEqual([]);
    expect(testRootsOf("bun scripts/test-seeded.ts ./__tests__")).toEqual([]);
  });

  test("are read from the package's own test script", () => {
    expect(readTestScript('{"scripts":{"test":"bun test ./t"}}')).toBe(
      "bun test ./t",
    );
    expect(readTestScript('{"scripts":{"lint":"bun lint"}}')).toBeUndefined();
    expect(readTestScript("{}")).toBeUndefined();
    expect(suiteTestRoots(join(ROOT, "packages", "create"))).toEqual([
      "__tests__",
    ]);
    expect(suiteTestRoots(join(ROOT, "packages", "jobs"))).toEqual([]);
    expect(suiteTestRoots(join(ROOT, "scripts"))).toEqual([]);
  });

  test("select the files under them, or every file with none", () => {
    const files = ["__tests__/a.test.ts", "__tests__x/b.test.ts", "t.test.ts"];
    expect(underRoots(files, ["__tests__"])).toEqual(["__tests__/a.test.ts"]);
    expect(underRoots(files, [])).toEqual(files);
  });
});
