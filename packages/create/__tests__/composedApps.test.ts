/**
 * Every option set's app, made from this checkout and held to its own
 * scripts: its type check, lint, format check, tests and typed-client
 * check, against this checkout's packages. The marked places compile only
 * once filled, so this is where a module's snippets are checked. The
 * scaffold matrix (`scripts/matrix.ts`) runs the same steps on apps made by
 * the real `bun create bunnery` from packed packages.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it, setDefaultTimeout } from "bun:test";
import {
  composeInRepo,
  generateClient,
  removeComposed,
  run,
} from "../scripts/inRepo";
import { OPTION_SETS } from "../scripts/sets";

// Each set runs five tools, and the lint is type-aware.
setDefaultTimeout(120_000);

afterAll(removeComposed);

describe("each option set's app", () => {
  for (const set of OPTION_SETS) {
    it(`${set.key}: type-checks, lints, is formatted, passes its tests and has a fresh client map`, async () => {
      const app = await composeInRepo(set, "apps");
      const steps: [string, string[]][] = [
        ["typecheck", ["bun", "--check"]],
        ["lint", ["bun", "lint"]],
        ["format:check", ["bun", "fmt", "--check"]],
        ["test", ["bun", "test"]],
        ["check:client", generateClient(app, true)],
      ];
      const failed: string[] = [];
      for (const [name, cmd] of steps) {
        const result = await run(cmd, app);
        if (result.code !== 0)
          failed.push(
            `${name} (exit ${result.code}):\n${result.output.slice(-3000)}`,
          );
      }
      expect(failed).toEqual([]);
    });
  }

  it("negative control: a type error planted in a set's app fails its type check", async () => {
    const app = await composeInRepo(OPTION_SETS[0], "control");
    writeFileSync(
      join(app, "src/planted.ts"),
      "export const n: number = 'not a number';\n",
    );
    expect((await run(["bun", "--check"], app)).code).not.toBe(0);
  });

  it("negative control: a misformatted file planted in a set's app fails its format check", async () => {
    const app = await composeInRepo(OPTION_SETS[0], "control-format");
    expect(
      (await run(["bun", "fmt", "--check"], app)).code,
      "the app as made",
    ).toBe(0);
    writeFileSync(join(app, "src/planted.ts"), "export const n   =  1\n");
    const planted = await run(["bun", "fmt", "--check"], app);
    expect(planted.code, planted.output).not.toBe(0);
    expect(planted.output).toContain("src/planted.ts");
  });

  it("negative control: a lint error planted in a set's app fails its lint", async () => {
    const app = await composeInRepo(OPTION_SETS[0], "control-lint");
    writeFileSync(
      join(app, "src/planted.ts"),
      "export function planted() {\n  var n = 1;\n  return n;\n}\n",
    );
    const planted = await run(["bun", "lint"], app);
    expect(planted.code, planted.output).not.toBe(0);
    expect(planted.output).toContain("no-var");
  });

  it("negative control: a planted `any` and a planted `x as T` each fail its lint, and `as const` passes", async () => {
    const app = await composeInRepo(OPTION_SETS[0], "control-casts");
    const planted = join(app, "src/planted.ts");
    writeFileSync(
      planted,
      'export const point = { x: 1 } as const;\nexport const table = { a: "b" } as const satisfies Record<string, string>;\n',
    );
    const constant = await run(["bun", "lint"], app);
    expect(constant.code, constant.output).toBe(0);

    writeFileSync(
      planted,
      "export function read(value: unknown): string {\n  return value as string;\n}\n",
    );
    const cast = await run(["bun", "lint"], app);
    expect(cast.code, cast.output).not.toBe(0);
    expect(cast.output).toContain("consistent-type-assertions");

    writeFileSync(
      planted,
      "export function read(value: any): string {\n  return String(value);\n}\n",
    );
    const anyType = await run(["bun", "lint"], app);
    expect(anyType.code, anyType.output).not.toBe(0);
    expect(anyType.output).toContain("no-explicit-any");
  });
});
