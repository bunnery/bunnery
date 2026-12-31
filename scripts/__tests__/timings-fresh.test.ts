/**
 * The timings rule: every committed timings file covers the files it orders,
 * within the thresholds `scripts/gate.ts` states and measures. A test or
 * example added without a refresh fails here with the command that
 * refreshes its file. The fixture cases are the negative controls.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import {
  isStale,
  PARALLEL_STALE_SHARE,
  ROOT,
  SEEDED_STALE_SHARE,
  STALE_MIN_FILES,
  staleTimingsReport,
  timingsStates,
} from "../gate";
import { REFRESHING_ENV } from "../test-timings";

test("every timings file in the repository is current", () => {
  const states = timingsStates(ROOT);
  // The rule covers what it should: every package's parallel file, the
  // sharded seeded files, and every examples directory.
  expect(
    states.some((state) => state.file === "packages/ui/bun-timings.json"),
  ).toBe(true);
  expect(
    states.some(
      (state) => state.file === "packages/jobs/bun-timings.seeded.json",
    ),
  ).toBe(true);
  expect(
    states.some((state) => state.file === "examples/jobs/example-timings.json"),
  ).toBe(true);
  // Under `test:scripts:timings` the scripts' own file is the one being
  // refreshed: leave it out, or a stale file could never be refreshed.
  const refreshing = process.env[REFRESHING_ENV];
  const stale = staleTimingsReport(
    states.filter((state) => join(ROOT, state.file) !== refreshing),
  );
  expect(
    stale,
    `stale timings files; refresh each, and commit it with the change that made it stale:\n${stale.join("\n")}`,
  ).toEqual([]);
});

describe("isStale", () => {
  test("a parallel file is stale past its share, once enough files are untimed", () => {
    expect(isStale("parallel", 100, 10)).toBe(false);
    expect(isStale("parallel", 100, 11)).toBe(true);
    expect(isStale("parallel", 20, STALE_MIN_FILES.parallel - 1)).toBe(false);
    expect(isStale("parallel", 20, STALE_MIN_FILES.parallel)).toBe(true);
    expect(PARALLEL_STALE_SHARE).toBe(0.1);
  });

  test("a seeded file is stale at a much smaller share", () => {
    expect(isStale("seeded", 300, 6)).toBe(false);
    expect(isStale("seeded", 300, 7)).toBe(true);
    expect(isStale("parallel", 300, 7)).toBe(false);
    expect(SEEDED_STALE_SHARE).toBe(0.02);
  });
});

describe("timingsStates on a fixture tree", () => {
  let root: string | undefined;
  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true });
    root = undefined;
  });

  /** Writes files under a fresh root: paths to contents. */
  const tree = (files: Record<string, string>): string => {
    const dir = mkdtempSync(join(tmpdir(), "timings-fresh-"));
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(join(dir, dirname(path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    }
    return dir;
  };
  const timings = (files: string[]) =>
    JSON.stringify({
      version: 1,
      files: Object.fromEntries(
        files.map((file, index) => [file, 1000 + index]),
      ),
    });
  const tests = (count: number) =>
    Array.from({ length: count }, (_, index) => `__tests__/t${index}.test.ts`);

  test("negative control: a package with 20 test files and 14 timed is stale, with its refresh command", () => {
    const files = tests(20);
    root = tree({
      "packages/pkg/package.json": "{}",
      "packages/pkg/bun-timings.json": timings(files.slice(0, 14)),
      ...Object.fromEntries(files.map((file) => [`packages/pkg/${file}`, ""])),
    });
    const [state] = timingsStates(root);
    expect(state).toMatchObject({
      file: "packages/pkg/bun-timings.json",
      files: 20,
      untimed: 6,
      stale: true,
    });
    expect(staleTimingsReport([state])).toEqual([
      "packages/pkg/bun-timings.json: 6 of 20 files untimed (30%); refresh it with: cd packages/pkg && bun run test:timings",
    ]);
  });

  test("the same package with 18 of 20 timed is current, and a bench project's tests do not count", () => {
    const files = tests(20);
    root = tree({
      "packages/pkg/package.json": "{}",
      "packages/pkg/bun-timings.json": timings(files.slice(0, 18)),
      ...Object.fromEntries(files.map((file) => [`packages/pkg/${file}`, ""])),
      ...Object.fromEntries(
        tests(10).map((file) => [`packages/pkg/bench/${file}`, ""]),
      ),
    });
    expect(timingsStates(root)).toMatchObject([
      { files: 20, untimed: 2, stale: false },
    ]);
  });

  test("negative control: a sharded package without its seeded file is wholly untimed", () => {
    const files = tests(10);
    root = tree({
      "packages/pkg/package.json": "{}",
      "packages/pkg/scripts/test-seeded.ts": "",
      "packages/pkg/bun-timings.json": timings(files),
      ...Object.fromEntries(files.map((file) => [`packages/pkg/${file}`, ""])),
    });
    expect(timingsStates(root)).toMatchObject([
      { file: "packages/pkg/bun-timings.json", stale: false },
      {
        file: "packages/pkg/bun-timings.seeded.json",
        untimed: 10,
        stale: true,
        refresh: "cd packages/pkg && bun run test:seeded --update-timings",
      },
    ]);
  });

  test("a package counts only the files its test script's paths reach", () => {
    // As @bunnery/create: `bun test … ./__tests__`, beside templates that
    // carry test files of their own, which `bun run test` never runs.
    const own = tests(6);
    const template = [
      "templates/a/test/app.test.ts",
      "templates/b/test/app.test.ts",
      "templates/b/test/more.test.ts",
    ];
    const manifest = (test: string) => JSON.stringify({ scripts: { test } });
    root = tree({
      "packages/pkg/package.json": manifest(
        "bun test --check --parallel --timings=bun-timings.json ./__tests__",
      ),
      "packages/pkg/bun-timings.json": timings(own),
      ...Object.fromEntries(
        [...own, ...template].map((file) => [`packages/pkg/${file}`, ""]),
      ),
    });
    expect(timingsStates(root)).toMatchObject([
      { files: 6, untimed: 0, stale: false },
    ]);
    // Negative control: a script naming no path runs the whole directory,
    // so the templates' files count, and are untimed.
    writeFileSync(
      join(root, "packages/pkg/package.json"),
      manifest("bun test --check --parallel --timings=bun-timings.json"),
    );
    expect(timingsStates(root)).toMatchObject([
      { files: 9, untimed: 3, stale: false },
    ]);
  });

  test("negative control: an examples directory without its timings file is stale; its helpers do not count", () => {
    root = tree({
      "examples/demo/run-all.ts": "",
      "examples/demo/01-a/one.ts": "",
      "examples/demo/01-a/two.ts": "",
      "examples/demo/02-b/three.ts": "",
      "examples/demo/02-b/helpers/not-one.ts": "",
    });
    expect(timingsStates(root)).toMatchObject([
      {
        file: "examples/demo/example-timings.json",
        files: 3,
        untimed: 3,
        stale: true,
        refresh: "cd examples/demo && bun run-all.ts --update-timings",
      },
    ]);
    writeFileSync(
      join(root, "examples/demo/example-timings.json"),
      timings(["01-a/one.ts", "01-a/two.ts", "02-b/three.ts"]),
    );
    expect(timingsStates(root)).toMatchObject([{ untimed: 0, stale: false }]);
  });
});
