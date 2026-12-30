/**
 * The shared examples runner: the plan (what runs, in what order) on its own,
 * then end to end over a fixture directory whose examples record the order
 * they start in.
 */
import {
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
import type { ExampleOptions } from "../examples-runner";
import {
  EXAMPLE_TIMINGS,
  MIN_POOLED_FILES,
  parseExampleArgs,
  planRun,
} from "../examples-runner";

// These start processes and git: on a busy machine (a load of 50 and more) a
// case takes longer than bun:test's 5 s default without anything being wrong.
setDefaultTimeout(60_000);

const MODULE = join(import.meta.dir, "..", "examples-runner.ts");

const options = (overrides: Partial<ExampleOptions> = {}): ExampleOptions => ({
  only: [],
  jobs: 4,
  widthWasAsked: false,
  phase: "all",
  updateTimings: false,
  ...overrides,
});

const MANY = Array.from(
  { length: MIN_POOLED_FILES + 2 },
  (_, index) => `0${index % 3}-x/e${String(index).padStart(2, "0")}.ts`,
).sort();

describe("planRun", () => {
  test("starts the untimed examples first, then the timed ones longest first", () => {
    const timings = { [MANY[0]]: 100, [MANY[1]]: 900, [MANY[2]]: 500 };
    const plan = planRun(MANY, [], options(), timings);
    const untimed = MANY.filter((file) => !(file in timings));
    expect(plan.pooled).toEqual([...untimed, MANY[1], MANY[2], MANY[0]]);
    expect(plan.width).toBe(4);
  });

  test("holds the alone examples back, in folder order, after the pool", () => {
    const alone = [MANY[5], MANY[2]];
    const plan = planRun(MANY, alone, options(), {});
    expect(plan.alone).toEqual([MANY[2], MANY[5]]);
    expect(plan.pooled).not.toContain(MANY[2]);
    expect(plan.pooled).toHaveLength(MANY.length - 2);
  });

  test("--phase pooled leaves the alone examples out; --phase alone runs only them", () => {
    const alone = [MANY[3]];
    const pooled = planRun(MANY, alone, options({ phase: "pooled" }), {});
    expect(pooled.alone).toEqual([]);
    expect(pooled.pooled).not.toContain(MANY[3]);
    const only = planRun(MANY, alone, options({ phase: "alone" }), {});
    expect(only).toEqual({ pooled: [], alone: [MANY[3]], width: 4 });
  });

  test("a serial run is every example in folder order, timings and alone list ignored", () => {
    const plan = planRun(
      MANY,
      [MANY[0]],
      options({ jobs: 1, widthWasAsked: true }),
      { [MANY[9]]: 9999 },
    );
    expect(plan).toEqual({ pooled: MANY, alone: [], width: 1 });
  });

  test("a small run goes serially unless a width was named", () => {
    const few = MANY.slice(0, MIN_POOLED_FILES - 1);
    expect(planRun(few, [], options(), {}).width).toBe(1);
    expect(planRun(few, [], options({ widthWasAsked: true }), {}).width).toBe(
      4,
    );
  });

  test("a serial run with a phase named still splits the alone examples out", () => {
    const plan = planRun(
      MANY,
      [MANY[0]],
      options({ jobs: 1, phase: "pooled" }),
      {},
    );
    expect(plan.pooled).toEqual(MANY.slice(1));
  });
});

describe("parseExampleArgs", () => {
  test("reads the widths, prefixes, phase and timings flag", () => {
    const parsed = parseExampleArgs(
      ["02", "--jobs", "8", "--phase", "pooled", "--update-timings", "07"],
      4,
      undefined,
    );
    expect(parsed).toEqual({
      ok: true,
      options: {
        only: ["02", "07"],
        jobs: 8,
        widthWasAsked: true,
        phase: "pooled",
        updateTimings: true,
      },
    });
    expect(parseExampleArgs(["--phase=alone"], 4, undefined).ok).toBe(true);
  });

  test("EXAMPLE_JOBS is a named width; --serial is one", () => {
    expect(parseExampleArgs([], 4, "6")).toMatchObject({
      options: { jobs: 6, widthWasAsked: true },
    });
    expect(parseExampleArgs(["--serial"], 4, undefined)).toMatchObject({
      options: { jobs: 1, widthWasAsked: true },
    });
    expect(parseExampleArgs([], 2, undefined)).toMatchObject({
      options: { jobs: 2, widthWasAsked: false },
    });
  });

  test("refuses a bad width, a bad phase and an unknown option", () => {
    for (const argv of [
      ["--jobs", "0"],
      ["--jobs=x"],
      ["--phase", "first"],
      ["--nope"],
    ])
      expect(parseExampleArgs(argv, 4, undefined).ok, argv.join(" ")).toBe(
        false,
      );
  });
});

/** An example that records its start, then sleeps `ms` and exits with `code` (or prints `skipped:`). */
const example = (ms: number, code = 0, skip = false) =>
  `import { appendFileSync } from "node:fs";
appendFileSync(process.env.ORDER_LOG!, import.meta.path.split("/").slice(-2).join("/") + "\\n");
await Bun.sleep(${ms});
${skip ? 'console.log("skipped: needs a server");' : ""}
process.exit(${code});
`;

describe("runExamples over a fixture directory", () => {
  let root: string;
  const log = () => join(root, "order.log");
  const files: Record<string, string> = {
    "01-a/quick.ts": example(10),
    "01-a/slow.ts": example(600),
    "02-b/middle.ts": example(200),
    "02-b/skipper.ts": example(10, 0, true),
    "03-c/timed.ts": example(50),
    "helpers/not-an-example.ts": "process.exit(1);\n",
    "03-c/helpers/also-not.ts": "process.exit(1);\n",
  };

  /** Writes the fixture and a run-all.ts with these settings. */
  const write = (runAlone: string[]) => {
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(join(root, dirname(name)), { recursive: true });
      writeFileSync(join(root, name), text);
    }
    writeFileSync(
      join(root, "run-all.ts"),
      `import { runExamples } from ${JSON.stringify(MODULE)};
process.exit(await runExamples({ root: import.meta.dir, defaultJobs: 2, runAlone: ${JSON.stringify(runAlone)}, exclude: [/\\/helpers\\//, /^helpers\\//], timeoutMs: 30_000, summarySuffix: " (fixture)" }, process.argv.slice(2), { load: () => 0, cores: 16 }));
`,
    );
  };

  const run = async (args: string[]) => {
    rmSync(log(), { force: true });
    const child = Bun.spawn({
      cmd: [process.execPath, join(root, "run-all.ts"), ...args],
      cwd: root,
      env: { ...process.env, ORDER_LOG: log(), EXAMPLE_JOBS: undefined },
      stdout: "pipe",
      stderr: "pipe",
    });
    const [out, err, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    const started = (() => {
      try {
        return readFileSync(log(), "utf8").trim().split("\n");
      } catch {
        return [];
      }
    })();
    return { code, out: out + err, started };
  };

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "examples-runner-"));
    write(["03-c/timed.ts"]);
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  test("runs the numbered examples, skips the helpers, prints the summary line", async () => {
    const { code, out, started } = await run(["--jobs", "2"]);
    expect(code, out).toBe(0);
    expect(started.sort()).toEqual([
      "01-a/quick.ts",
      "01-a/slow.ts",
      "02-b/middle.ts",
      "02-b/skipper.ts",
      "03-c/timed.ts",
    ]);
    expect(out).toContain(
      "5 examples: 4 passed, 1 skipped, 0 failed (fixture)",
    );
    expect(out).toMatch(
      / {2}skip {2}02-b\/skipper\.ts\s+skipped: needs a server/,
    );
  });

  test("the alone example starts last, after the pool has drained", async () => {
    const { started } = await run(["--jobs", "2"]);
    expect(started.at(-1)).toBe("03-c/timed.ts");
  });

  test("--update-timings records the passes (not the skip), and the next pool starts the longest first", async () => {
    const written = await run(["--jobs", "2", "--update-timings"]);
    expect(written.code, written.out).toBe(0);
    const recorded = (
      JSON.parse(readFileSync(join(root, EXAMPLE_TIMINGS), "utf8")) as {
        files: Record<string, number>;
      }
    ).files;
    expect(Object.keys(recorded).sort()).toEqual([
      "01-a/quick.ts",
      "01-a/slow.ts",
      "02-b/middle.ts",
      "03-c/timed.ts",
    ]);
    // Judged against the times it recorded, not the sleeps: each includes a
    // process's start-up, which on a loaded machine is bigger than the gaps
    // between the sleeps (10 ms read slower than 200 ms at a load of 30).
    /** Longest first, ties by name, as the runner orders them. */
    const longestFirst = (files: string[]) =>
      [...files].sort((a, b) => recorded[b] - recorded[a] || (a < b ? -1 : 1));
    expect(Object.keys(recorded)).toEqual(longestFirst(Object.keys(recorded)));
    const next = await run(["--jobs", "1", "--phase", "pooled"]);
    // Serial, with a phase: folder order, the alone example left out.
    expect(next.started).toEqual([
      "01-a/quick.ts",
      "01-a/slow.ts",
      "02-b/middle.ts",
      "02-b/skipper.ts",
    ]);
    const pooled = await run(["--jobs", "2", "--phase", "pooled"]);
    // The untimed skipper and the longest timed one start together (in
    // either order), then the rest longest first.
    const timed = longestFirst([
      "01-a/quick.ts",
      "01-a/slow.ts",
      "02-b/middle.ts",
    ]);
    expect(pooled.started.slice(0, 2).sort()).toEqual(
      [timed[0], "02-b/skipper.ts"].sort(),
    );
    expect(pooled.started.slice(2)).toEqual(timed.slice(1));
    expect(pooled.started).not.toContain("03-c/timed.ts");
    expect(pooled.out).toContain("4 examples:");
  });

  test("--phase alone runs only the alone examples", async () => {
    const { code, started, out } = await run(["--phase", "alone"]);
    expect(code, out).toBe(0);
    expect(started).toEqual(["03-c/timed.ts"]);
    expect(out).toContain("1 examples: 1 passed, 0 skipped, 0 failed");
  });

  test("negative control: a failing example fails the run and shows its output", async () => {
    writeFileSync(
      join(root, "02-b/broken.ts"),
      `console.log("the broken one's output");\nprocess.exit(3);\n`,
    );
    try {
      const { code, out } = await run(["--jobs", "2"]);
      expect(code).toBe(1);
      expect(out).toMatch(/ {2}FAIL {2}02-b\/broken\.ts/);
      expect(out).toContain("        the broken one's output");
      expect(out).toContain("1 failed");
    } finally {
      rmSync(join(root, "02-b/broken.ts"));
    }
  });

  test("negative control: an alone entry that names no example stops the run with exit 2", async () => {
    write(["03-c/renamed.ts"]);
    try {
      const { code, out, started } = await run([]);
      expect(code).toBe(2);
      expect(out).toContain("run-all: no such example: 03-c/renamed.ts");
      expect(started).toEqual([]);
    } finally {
      write(["03-c/timed.ts"]);
    }
  });
});

describe("every examples directory", () => {
  test("runs its examples through the shared runner", () => {
    // scripts/gate.ts passes `--phase pooled` and `--phase alone` to every
    // examples/**/run-all.ts: a runner of its own reads those as folder
    // prefixes, runs nothing and exits 0.
    const repo = join(import.meta.dir, "..", "..");
    const own = [
      ...new Bun.Glob("examples/**/run-all.ts").scanSync({ cwd: repo }),
    ]
      .filter((file) => !file.includes("/node_modules/"))
      .filter(
        (file) =>
          !readFileSync(join(repo, file), "utf8").includes(
            'scripts/examples-runner"',
          ),
      )
      .sort();
    expect(own).toEqual([]);
  });
});
