/**
 * The generated module is formatted (typed-client plan R10): `bun fmt`
 * (Prettier's layout, the repo's formatter) leaves it unchanged. Checked on
 * the golden files and on a sweep of layouts built to sit either side of
 * the 80-column line, where Prettier's choices change: unions in a
 * property, an alias, an array, a type argument and a tuple; intersections;
 * long names and keys; the manifest's objects. The zod modules (PR-C4) are
 * held to it the same way: their goldens, both flavours, and a sweep of their
 * own (`fixtures/zodSweep.ts`) through call arguments, member chains and
 * Prettier's assignment layouts. Both modules of a run of seeded random
 * documents (`fixtures/randomDocument.ts`) are held to it too, for the
 * nestings no sweep lists, and so is the arktype module (`--arktype`) of
 * both sweeps and the random documents.
 *
 * `bun fmt` is the repo's formatter on its development floor (Bun 1.4.4);
 * on a Bun without it both tests skip, visibly.
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "bun:test";
import { generateRoutes } from "../../lib/codegen/index";
import { randomDocument } from "./fixtures/randomDocument";
import { sweepDocument } from "./fixtures/sweep";
import { zodSweepDocument } from "./fixtures/zodSweep";

const FIXTURES = join(import.meta.dir, "fixtures");
const dir = await mkdtemp(join(tmpdir(), "bun-client-format-"));
afterAll(() => rm(dir, { recursive: true, force: true }));

/** Whether this Bun has `bun fmt`. */
const hasFmt =
  Bun.spawnSync([process.execPath, "fmt", "--help"], {
    stdout: "ignore",
    stderr: "ignore",
  }).exitCode === 0;

/** Runs `bun fmt --check` on `files` in `cwd`: its exit status and output. */
function fmtCheck(
  cwd: string,
  files: readonly string[],
): { code: number; output: string } {
  const run = Bun.spawnSync([process.execPath, "fmt", "--check", ...files], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  });
  return {
    code: run.exitCode,
    output: `${run.stdout.toString()}${run.stderr.toString()}`,
  };
}

describe("the generated module is formatted", () => {
  it.skipIf(!hasFmt)("bun fmt leaves the golden files unchanged", () => {
    const result = fmtCheck(FIXTURES, [
      "app.gen.ts",
      "returns.gen.ts",
      "corpus.gen.ts",
      "thirdParty.gen.ts",
      "app.zod-mini.gen.ts",
      "app.zod-classic.gen.ts",
      "corpus.zod-mini.gen.ts",
      "corpus.zod-classic.gen.ts",
      "app.arktype.gen.ts",
      "corpus.arktype.gen.ts",
    ]);
    expect(result).toEqual({ code: 0, output: expect.any(String) as string });
  });

  it.skipIf(!hasFmt)(
    "bun fmt leaves a sweep of layouts across the 80-column line unchanged",
    async () => {
      const { code } = generateRoutes(sweepDocument());
      const file = join(dir, "sweep.gen.ts");
      await writeFile(file, code);
      const result = fmtCheck(dir, ["sweep.gen.ts"]);
      if (result.code !== 0) {
        // Show what the formatter would change.
        const copy = join(dir, "sweep.formatted.ts");
        await writeFile(copy, code);
        Bun.spawnSync([process.execPath, "fmt", copy], { cwd: dir });
        const diff = Bun.spawnSync(["diff", file, copy], { stdout: "pipe" });
        throw new Error(
          `bun fmt would reformat the sweep:\n${diff.stdout.toString().slice(0, 4000)}`,
        );
      }
      expect(result.code).toBe(0);
    },
  );

  it.skipIf(!hasFmt).each(["mini", "classic"] as const)(
    "bun fmt leaves the zod sweep unchanged (%s)",
    async (flavour) => {
      const { zod } = generateRoutes(zodSweepDocument(), {
        zod: { flavour, routesModule: "./sweep.gen" },
      });
      const file = join(dir, `zod-sweep-${flavour}.gen.ts`);
      await writeFile(file, zod!.code);
      const result = fmtCheck(dir, [`zod-sweep-${flavour}.gen.ts`]);
      if (result.code !== 0) {
        const copy = join(dir, `zod-sweep-${flavour}.formatted.ts`);
        await writeFile(copy, zod!.code);
        Bun.spawnSync([process.execPath, "fmt", copy], { cwd: dir });
        const diff = Bun.spawnSync(["diff", file, copy], { stdout: "pipe" });
        throw new Error(
          `bun fmt would reformat the zod sweep:\n${diff.stdout.toString().slice(0, 4000)}`,
        );
      }
      expect(result.code).toBe(0);
    },
  );

  it.skipIf(!hasFmt)(
    "bun fmt leaves both modules of random documents unchanged",
    async () => {
      const folder = await mkdtemp(join(dir, "random-"));
      const written = new Map<string, string>();
      for (let seed = 1; seed <= 60; seed++) {
        for (const flavour of ["mini", "classic"] as const) {
          const { code, zod } = generateRoutes(randomDocument(seed), {
            zod: { flavour, routesModule: "./routes.gen" },
          });
          written.set(`seed${seed}.${flavour}.gen.ts`, zod!.code);
          written.set(`seed${seed}.gen.ts`, code);
        }
      }
      for (const [name, code] of written)
        await writeFile(join(folder, name), code);
      const run = Bun.spawnSync([process.execPath, "fmt", folder], {
        cwd: dir,
        stderr: "pipe",
      });
      expect({ code: run.exitCode, error: run.stderr.toString() }).toEqual({
        code: 0,
        error: expect.any(String) as string,
      });
      const reformatted: string[] = [];
      for (const [name, code] of written)
        if ((await Bun.file(join(folder, name)).text()) !== code)
          reformatted.push(name);
      expect(reformatted).toEqual([]);
    },
    30_000,
  );

  it.skipIf(!hasFmt)(
    "bun fmt leaves the arktype modules of the sweeps and random documents unchanged",
    async () => {
      const folder = await mkdtemp(join(dir, "arktype-"));
      const written = new Map<string, string>([
        [
          "sweep.gen.ts",
          generateRoutes(sweepDocument(), {
            arktype: { routesModule: "./r.gen" },
          }).arktype!.code,
        ],
        [
          "zod-sweep.gen.ts",
          generateRoutes(zodSweepDocument(), {
            arktype: { routesModule: "./r.gen" },
          }).arktype!.code,
        ],
      ]);
      for (let seed = 1; seed <= 60; seed++)
        written.set(
          `seed${seed}.gen.ts`,
          generateRoutes(randomDocument(seed), {
            arktype: { routesModule: "./r.gen" },
          }).arktype!.code,
        );
      for (const [name, code] of written)
        await writeFile(join(folder, name), code);
      const run = Bun.spawnSync([process.execPath, "fmt", folder], {
        cwd: dir,
        stderr: "pipe",
      });
      expect(run.exitCode).toBe(0);
      const reformatted: string[] = [];
      for (const [name, code] of written)
        if ((await Bun.file(join(folder, name)).text()) !== code)
          reformatted.push(name);
      expect(reformatted).toEqual([]);
    },
    30_000,
  );

  it.each(["mini", "classic"] as const)(
    "a checked array breaks what it holds when that does not fit (%s, #973)",
    (flavour) => {
      const { zod } = generateRoutes(
        {
          openapi: "3.1.0",
          info: { title: "t", version: "1" },
          paths: {},
          components: {
            schemas: {
              Grant: {
                type: "object",
                required: ["scopes", "codes"],
                properties: {
                  scopes: {
                    type: "array",
                    minItems: 1,
                    items: {
                      type: "string",
                      enum: [
                        "connections.create",
                        "liens.service",
                        "liquidations.request",
                        "launches.create",
                        "events.write",
                      ],
                    },
                  },
                  codes: {
                    type: "array",
                    maxItems: 4,
                    items: { type: "string", minLength: 4 },
                  },
                },
              },
            },
          },
        },
        { zod: { flavour, routesModule: "./routes.gen" } },
      );
      expect(zod!.code).toContain(`  scopes: z
    .array(
      z.enum([
        "connections.create",
        "liens.service",
        "liquidations.request",
        "launches.create",
        "events.write",
      ]),
    )
    .check(z.minLength(1)),
  codes: z.array(z.string().check(z.minLength(4))).check(z.maxLength(4)),
`);
    },
  );
});
