/**
 * `scripts/test-seeded.ts`, the package's order check (#926): which files it
 * shuffles, which it runs in file order, the commands it runs and how it reads
 * their results. The run itself is `bun run test:seeded`.
 */
import { resolve } from "node:path";
import { describe, expect, test } from "bun:test";
import {
  discoverTestFiles,
  IN_ORDER_PATTERN,
  parseCounts,
  runProblem,
  splitFiles,
  testArgs,
} from "../scripts/test-seeded";

/** The package root. */
const ROOT = resolve(import.meta.dir, "..");

/** The conformance kit's files, one per engine, as they are today. */
const CONFORMANCE = [
  "__tests__/sql/conformance.mariadb.test.ts",
  "__tests__/sql/conformance.mysql.test.ts",
  "__tests__/sql/conformance.postgres.test.ts",
  "__tests__/sql/conformance.sqlite.test.ts",
];

describe("splitFiles", () => {
  test("runs the conformance kit's files in order and shuffles the rest", () => {
    const files = [
      "__tests__/sql/unit.test.ts",
      ...CONFORMANCE,
      "__tests__/address.test.ts",
    ];
    expect(splitFiles(files)).toEqual({
      randomized: ["__tests__/address.test.ts", "__tests__/sql/unit.test.ts"],
      inOrder: CONFORMANCE,
    });
  });

  test("keeps every file, each in one run, whatever order they arrive in", () => {
    const files = [
      ...CONFORMANCE,
      "__tests__/a.test.ts",
      "__tests__/b.test.ts",
    ];
    const forward = splitFiles(files);
    expect(splitFiles([...files].reverse())).toEqual(forward);
    const all = [...forward.randomized, ...forward.inOrder];
    expect(all.sort()).toEqual([...files].sort());
  });

  test("takes only the conformance files' own spelling", () => {
    for (const file of [
      "__tests__/sql/conformance.ts",
      "__tests__/sql/conformanceX.test.ts",
      "__tests__/conformance.sqlite.test.ts",
      "__tests__/sql/deep/conformance.sqlite.test.ts",
      "__tests__/sql/my.conformance.sqlite.test.ts",
    ]) {
      expect(IN_ORDER_PATTERN.test(file)).toBe(false);
    }
    expect(
      IN_ORDER_PATTERN.test("__tests__/sql/conformance.libsql.test.ts"),
    ).toBe(true);
  });
});

describe("discoverTestFiles", () => {
  test("finds this package's test files, this one and the four conformance files included", () => {
    const files = discoverTestFiles(ROOT);
    expect(files).toContain("__tests__/testSeeded.test.ts");
    expect(files.some((file) => file.includes("node_modules"))).toBe(false);
    expect(files).toEqual([...files].sort());
    const { randomized, inOrder } = splitFiles(files);
    expect(inOrder).toEqual(CONFORMANCE);
    expect(randomized).toContain("__tests__/testSeeded.test.ts");
    expect(randomized.length + inOrder.length).toBe(files.length);
  });
});

describe("testArgs", () => {
  test("shuffles with the seed, each file as a ./ path", () => {
    expect(testArgs(["__tests__/a.test.ts", "__tests__/b.test.ts"], 7)).toEqual(
      [
        "test",
        "--randomize",
        "--seed=7",
        "./__tests__/a.test.ts",
        "./__tests__/b.test.ts",
      ],
    );
  });

  test("runs in file order without a seed", () => {
    expect(testArgs(CONFORMANCE)).toEqual([
      "test",
      ...CONFORMANCE.map((file) => `./${file}`),
    ]);
  });

  test("passes seed 0 on, rather than reading it as none", () => {
    expect(testArgs(["__tests__/a.test.ts"], 0)).toContain("--seed=0");
  });
});

describe("parseCounts and runProblem", () => {
  const summary = [
    " 225 pass",
    " 12 skip",
    " 0 fail",
    " 868 expect() calls",
    "Ran 237 tests across 24 files. [15.92s]",
  ].join("\n");

  test("reads bun test's summary", () => {
    expect(parseCounts(summary)).toEqual({
      pass: 225,
      fail: 0,
      skip: 12,
      files: 24,
    });
  });

  test("passes a clean run that ran every file", () => {
    expect(runProblem(parseCounts(summary), 0, null, 24)).toBeUndefined();
  });

  test("fails a run with a failed test, a crash, a signal, a bad exit or a missing file", () => {
    const counts = parseCounts(summary);
    expect(
      runProblem(
        parseCounts(summary.replace(" 0 fail", " 3 fail")),
        1,
        null,
        24,
      ),
    ).toBe("3 failed");
    expect(runProblem(parseCounts("Segmentation fault"), 139, null, 24)).toBe(
      "crashed (exit 139, no summary)",
    );
    expect(runProblem(counts, null, "SIGTERM", 24)).toBe("killed by SIGTERM");
    expect(runProblem(counts, 1, null, 24)).toBe("exit 1");
    expect(runProblem(counts, 0, null, 25)).toBe("ran 24 files, expected 25");
  });
});
