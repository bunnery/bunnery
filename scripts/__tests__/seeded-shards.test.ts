/**
 * The shared seeded-shard runner, end to end: real `bun test` shards over a
 * fixture package, with a planted leak between two files as the negative
 * control (they fail when they share a shard and pass when they do not), and
 * the command-line reading on its own.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import type { SeededSuite } from "../seeded-shards";
import { parseSeededArgs, partitionFiles, usage } from "../seeded-shards";

// These start processes and git: on a busy machine (a load of 50 and more) a
// case takes longer than bun:test's 5 s default without anything being wrong.
setDefaultTimeout(60_000);

const MODULE = join(import.meta.dir, "..", "seeded-shards.ts");

/** Each file plants a global the other must not see: whichever runs second in one process fails. */
const LEAK_A = `import { expect, test } from "bun:test";
test("a sees no b", () => {
  expect((globalThis as Record<string, unknown>).__leakB).toBeUndefined();
  (globalThis as Record<string, unknown>).__leakA = true;
});
`;
const LEAK_B = LEAK_A.replaceAll("__leakB", "__leakX")
  .replaceAll("__leakA", "__leakB")
  .replaceAll("__leakX", "__leakA")
  .replace("a sees no b", "b sees no a");
const PLAIN = `import { expect, test } from "bun:test";
test("passes", () => expect(1).toBe(1));
`;
const ENV_READER = `import { expect, test } from "bun:test";
test("runs without the fixture variable", () => {
  expect(process.env.SEEDED_FIXTURE_URL).toBeUndefined();
});
`;
const SLOW = `import { test } from "bun:test";
test("sleeps", async () => { await Bun.sleep(60_000); }, 120_000);
`;

/** A fixture package, and a driver that runs {@link MODULE}'s runner on it. */
function fixture(
  files: Record<string, string>,
  suite: Partial<SeededSuite> = {},
): string {
  const root = mkdtempSync(join(tmpdir(), "seeded-shards-"));
  for (const [name, text] of Object.entries(files))
    writeFileSync(join(root, name), text);
  const config = {
    packageDir: "packages/fixture",
    defaultShards: 2,
    checkProjects: [],
    logPrefix: "fixture",
    ...suite,
  };
  const stripped = suite.stripped
    ? `stripped: { ...${JSON.stringify({ ...suite.stripped, pattern: undefined })}, pattern: ${suite.stripped.pattern.toString()} },`
    : "";
  writeFileSync(
    join(root, "driver.ts"),
    `import { runSeeded } from ${JSON.stringify(MODULE)};
const suite = { ...${JSON.stringify({ ...config, stripped: undefined })}, ${stripped} root: import.meta.dir };
// A quiet machine, so the load guard never decides these tests.
process.exit(await runSeeded(suite, process.argv.slice(2), { load: () => 0, cores: 16 }));
`,
  );
  return root;
}

/** Runs the driver; resolves its exit status and output. */
async function run(
  root: string,
  args: string[],
  env: Record<string, string> = {},
): Promise<{ code: number; out: string }> {
  const child = Bun.spawn({
    cmd: [
      process.execPath,
      join(root, "driver.ts"),
      "--log-dir",
      join(root, "logs"),
      ...args,
    ],
    cwd: root,
    env: { ...process.env, ...env },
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

/** The first seed from 1 at which `together` decides whether the two leak files share a shard. */
function seedWhere(files: string[], shards: number, together: boolean): number {
  for (let seed = 1; seed < 1000; seed++) {
    const groups = partitionFiles(files, seed, shards);
    const same = groups.some(
      (group) =>
        group.includes("leak-a.test.ts") && group.includes("leak-b.test.ts"),
    );
    if (same === together) return seed;
  }
  throw new Error("no such seed");
}

describe("runSeeded on a fixture package", () => {
  const files = {
    "leak-a.test.ts": LEAK_A,
    "leak-b.test.ts": LEAK_B,
    "c.test.ts": PLAIN,
    "d.test.ts": PLAIN,
  };
  const names = Object.keys(files);
  let root: string;
  beforeAll(() => {
    root = fixture(files);
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  test("negative control: the planted leak fails the shard that holds both files, and the run", async () => {
    const seed = seedWhere(names, 2, true);
    const { code, out } = await run(root, ["--seed", String(seed)]);
    expect(code, out).toBe(1);
    expect(out).toContain(`test-seeded: seed ${seed}\n`);
    expect(out).toMatch(/shard \d: 1 failed/);
    expect(out).toMatch(/\(fail\) leak-[ab]\.test\.ts > [ab] sees no [ab]/);
    expect(out).toContain("of 2 shards failed");
  });

  test("the same files pass when the seed puts them in different shards", async () => {
    const seed = seedWhere(names, 2, false);
    const { code, out } = await run(root, ["--seed", String(seed)]);
    expect(code, out).toBe(0);
    expect(out).toMatch(/total\s+4\s+4\s+0\s+0/);
  });

  test("one shard is the plain serial run, and catches the leak", async () => {
    const { code, out } = await run(root, ["--seed", "5", "--shards", "1"]);
    expect(code, out).toBe(1);
    expect(out).toContain("4 files in 1 serial shard;");
  });

  test("prints each shard's serial command, which reproduces the shard", async () => {
    const seed = seedWhere(names, 2, true);
    const { out } = await run(root, ["--seed", String(seed)]);
    const commands = [
      ...out.matchAll(/^ {2}bun (test --randomize --seed=\d+ .*)$/gm),
    ].map((match) => match[1]);
    expect(commands).toHaveLength(2);
    expect(out).toContain("serially, from packages/fixture:");
    const failing = commands.find(
      (command) => command.includes("leak-a") && command.includes("leak-b"),
    )!;
    const child = Bun.spawnSync({
      cmd: [process.execPath, ...failing.split(" ")],
      cwd: root,
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(child.exitCode).toBe(1);
    const other = commands.find((command) => command !== failing)!;
    expect(
      Bun.spawnSync({ cmd: [process.execPath, ...other.split(" ")], cwd: root })
        .exitCode,
    ).toBe(0);
  });

  test("picks and prints a fresh seed when none is given, so runs pair different files", async () => {
    const first = await run(root, ["--shards", "4"]);
    const second = await run(root, ["--shards", "4"]);
    const seedOf = (out: string) =>
      /test-seeded: seed (\d+) \(picked; pass --seed to reproduce\)/.exec(
        out,
      )?.[1];
    expect(seedOf(first.out), first.out).toBeDefined();
    expect(seedOf(second.out)).toBeDefined();
    expect(seedOf(first.out)).not.toBe(seedOf(second.out));
  });

  test("--update-timings writes the files' serial durations, and the next run is balanced by them", async () => {
    const seed = seedWhere(names, 2, false);
    const timings = join(root, "timings.json");
    const written = await run(root, [
      "--seed",
      String(seed),
      "--timings",
      timings,
      "--update-timings",
    ]);
    expect(written.code, written.out).toBe(0);
    const recorded = (await Bun.file(timings).json()) as {
      files: Record<string, number>;
    };
    expect(Object.keys(recorded.files).sort()).toEqual([...names].sort());
    const next = await run(root, [
      "--seed",
      String(seed),
      "--timings",
      timings,
    ]);
    expect(next.out).toContain("(4 of 4 files timed)");
  });

  test("does not write timings from a run that failed", async () => {
    const seed = seedWhere(names, 2, true);
    const timings = join(root, "failed-timings.json");
    const { out } = await run(root, [
      "--seed",
      String(seed),
      "--timings",
      timings,
      "--update-timings",
    ]);
    expect(out).toContain("not updated: a shard failed");
    expect(await Bun.file(timings).exists()).toBe(false);
  });

  test("refuses a bad command line with exit 2 and the usage", async () => {
    for (const args of [["--seed", "-1"], ["--shards", "0"], ["--nope"]]) {
      const { code, out } = await run(root, args);
      expect(code, args.join(" ")).toBe(2);
      expect(out).toContain("usage: bun scripts/test-seeded.ts");
    }
  });
});

describe("the type check", () => {
  test("a type error in a project starts no shard", async () => {
    const root = fixture(
      {
        "a.test.ts": PLAIN,
        "broken.ts": `export const n: number = "not a number";\n`,
        "tsconfig.json": `{ "include": ["broken.ts"] }\n`,
      },
      { checkProjects: ["."] },
    );
    try {
      const { code, out } = await run(root, ["--seed", "1"]);
      expect(code, out).toBe(1);
      expect(out).toContain("`bun --check` failed in . ");
      expect(out).toContain("no shard was started");
      expect(out).not.toContain("serial shard");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("stripped variables", () => {
  const stripped = {
    pattern: /^SEEDED_FIXTURE_\w+$/,
    names: ["SEEDED_FIXTURE_URL"],
    flag: "with-fixture",
    label: "fixture URLs",
    effect: "the fixture suites skip",
  };
  let root: string;
  beforeAll(() => {
    root = fixture({ "env.test.ts": ENV_READER }, { stripped });
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  test("are removed from the shards, and named in the reproduce command", async () => {
    const { code, out } = await run(root, ["--seed", "1"], {
      SEEDED_FIXTURE_URL: "fixture://placeholder",
    });
    expect(code, out).toBe(0);
    expect(out).toContain(
      "fixture URLs removed (SEEDED_FIXTURE_URL); the fixture suites skip",
    );
    expect(out).toContain(
      "  env -u SEEDED_FIXTURE_URL bun test --randomize --seed=1 ./env.test.ts",
    );
  });

  test("negative control: the suite's flag keeps them, and the file sees the variable", async () => {
    const { code, out } = await run(root, ["--seed", "1", "--with-fixture"], {
      SEEDED_FIXTURE_URL: "fixture://placeholder",
    });
    expect(code, out).toBe(1);
    expect(out).toContain("fixture URLs kept (SEEDED_FIXTURE_URL)");
  });
});

describe("a signal", () => {
  test("SIGTERM stops every shard's process group and exits 143", async () => {
    const root = fixture({ "slow-a.test.ts": SLOW, "slow-b.test.ts": SLOW });
    try {
      const child = Bun.spawn({
        cmd: [
          process.execPath,
          join(root, "driver.ts"),
          "--log-dir",
          join(root, "logs"),
          "--seed",
          "1",
        ],
        cwd: root,
        stdout: "pipe",
        stderr: "pipe",
      });
      const reader = child.stdout.getReader();
      let seen = "";
      while (!seen.includes("serial shards")) {
        const { value, done } = await reader.read();
        if (done) break;
        seen += new TextDecoder().decode(value);
      }
      await Bun.sleep(500);
      const started = performance.now();
      child.kill("SIGTERM");
      expect(await child.exited).toBe(143);
      expect(performance.now() - started).toBeLessThan(10_000);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 30_000);
});

describe("parseSeededArgs", () => {
  const suite: SeededSuite = {
    root: "/pkg",
    packageDir: "packages/pkg",
    defaultShards: 4,
    checkProjects: ["."],
    logPrefix: "pkg",
  };

  test("defaults: the suite's shards, a picked seed, the package's seeded timings", () => {
    const parsed = parseSeededArgs(suite, []);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.options.shards).toBe(4);
    expect(parsed.options.seedGiven).toBe(false);
    expect(parsed.options.timings).toBe("/pkg/bun-timings.seeded.json");
    expect(parsed.options.logDir).toBeUndefined();
  });

  test("takes the seed range bun test accepts, and refuses past it", () => {
    expect(parseSeededArgs(suite, ["--seed", "4294967295"]).ok).toBe(true);
    expect(parseSeededArgs(suite, ["--seed", "4294967296"]).ok).toBe(false);
    expect(parseSeededArgs(suite, ["--seed", "1.5"]).ok).toBe(false);
  });

  test("offers a suite's flag only to that suite", () => {
    expect(parseSeededArgs(suite, ["--with-databases"]).ok).toBe(false);
    expect(usage(suite)).not.toContain("--with-databases");
    const jobs = {
      ...suite,
      stripped: {
        pattern: /^X$/,
        names: [],
        flag: "with-databases",
        label: "x",
        effect: "y",
      },
    };
    const parsed = parseSeededArgs(jobs, ["--with-databases"]);
    expect(parsed.ok && parsed.options.keepStripped).toBe(true);
    expect(usage(jobs)).toContain("[--with-databases]");
  });

  test("--help asks for the usage", () => {
    expect(parseSeededArgs(suite, ["--help"])).toEqual({
      ok: false,
      help: true,
      message: "",
    });
  });
});
