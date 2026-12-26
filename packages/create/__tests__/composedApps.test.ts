/**
 * Every option set's app, made in the repository and held to its own
 * scripts: its type check, lint, format check, tests and typed-client
 * check, against this checkout's packages. The marked places compile only
 * once filled, so this is where a module's snippets are checked. The
 * scaffold matrix (`scripts/matrix.ts`) runs the same steps on apps made by
 * the real `bun create bunnery` from packed packages.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, setDefaultTimeout } from "bun:test";
import { BUN_CLIENT, composeInRepo, run } from "../scripts/inRepo";
import { OPTION_SETS } from "../scripts/sets";

// Each set runs five tools, and the lint is type-aware.
setDefaultTimeout(120_000);

describe("each option set's app", () => {
  for (const set of OPTION_SETS) {
    it(`${set.key}: type-checks, lints, is formatted, passes its tests and has a fresh client map`, async () => {
      const app = await composeInRepo(set, "apps");
      const steps: [string, string[]][] = [
        ["typecheck", ["bun", "--check"]],
        ["lint", ["bun", "lint"]],
        ["format:check", ["bun", "fmt", "--check"]],
        ["test", ["bun", "test"]],
        [
          "check:client",
          [
            "bun",
            BUN_CLIENT,
            "generate",
            "--module",
            "src/app.ts",
            "--export",
            "createApp",
            "--out",
            "src/client/api.gen.ts",
            "--check",
          ],
        ],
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
});
