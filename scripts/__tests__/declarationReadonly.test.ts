import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import ts from "typescript";
import { emitDeclarations, emitterTsc, REPO } from "../dtsPlanCitations";

/**
 * TypeScript 7's declaration emit drops the `readonly` of a nested property
 * whose value is an identifier, under a `const` type parameter
 * (microsoft/TypeScript#64059, still in 7.1.2). Its checker keeps it, so only
 * the shipped `.d.ts` is wrong, and a consumer of it may assign what the
 * source forbids. Two exported values are written that way, with `as const`
 * to keep it: @bunnery/common's `liveContract` and @bunnery/security's
 * `liveChannel()`.
 *
 * This emits both packages' declarations with the TypeScript 7 that
 * `bun run build:types` uses, and checks each value twice: every property in
 * its declared type is `readonly` (parsed), and a consumer type-checked by
 * TypeScript 7 against the declarations cannot assign one. The negative
 * control is a fixture of the same shape without `as const`, which both
 * checks must fail; once TypeScript stops dropping the modifier it passes,
 * and this says so, so the assertions can go.
 */

/** One declaration to check: where it is emitted, and how a consumer reaches its spec. */
interface Case {
  /** The project whose `tsconfig.build.json` emits it. */
  project: string;
  /** Its declaration file, relative to the emitted tree. */
  file: string;
  /** The exported name. */
  name: string;
  /** The consumer's probe, importing from `./<emitted>/<file>` as `$`. */
  probe: (from: string) => string;
}

/** `true` when `X` and `Y` are the same type, `readonly` modifiers included. */
const EQUAL = `type Equal<X, Y> = (<G>() => G extends X ? 1 : 2) extends (<G>() => G extends Y ? 1 : 2) ? true : false;
type ReadonlyTwoDeep<T> = { readonly [K in keyof T]: T[K] extends object ? { readonly [P in keyof T[K]]: T[K][P] } : T[K] };
declare function same<T extends true>(): void;`;

const CASES: Case[] = [
  {
    project: "packages/common",
    file: "live/contract.d.ts",
    name: "liveContract",
    probe: (from) => `import { liveContract } from "${from}";
${EQUAL}
type Spec = typeof liveContract.spec;
same<Equal<Spec, ReadonlyTwoDeep<Spec>>>();
// @ts-expect-error a nested property of the spec is readonly
liveContract.spec.receives.subscribe = liveContract.spec.receives.subscribe;
// @ts-expect-error a nested property of the spec is readonly
liveContract.spec.sends.hello = liveContract.spec.sends.hello;
`,
  },
  {
    project: "packages/security",
    file: "control/live/transports.d.ts",
    name: "liveChannel",
    probe: (from) => `import type { liveChannel } from "${from}";
${EQUAL}
type Spec = ReturnType<typeof liveChannel>["contract"]["spec"];
declare const spec: Spec;
same<Equal<Spec, ReadonlyTwoDeep<Spec>>>();
// @ts-expect-error a nested property of the spec is readonly
spec.receives.subscribe = spec.receives.subscribe;
// @ts-expect-error a nested property of the spec is readonly
spec.sends["ban.changed"] = spec.sends["ban.changed"];
`,
  },
];

/**
 * The properties of `name`'s declared type (a `const`'s annotation or a
 * function's return type) that are not `readonly`, as dotted paths.
 */
function mutableProperties(text: string, name: string): string[] {
  const source = ts.createSourceFile(
    "x.d.ts",
    text,
    ts.ScriptTarget.Latest,
    true,
  );
  let type: ts.TypeNode | undefined;
  for (const statement of source.statements) {
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && declaration.name.text === name)
          type = declaration.type;
      }
    } else if (
      ts.isFunctionDeclaration(statement) &&
      statement.name?.text === name
    ) {
      type = statement.type;
    }
  }
  if (type === undefined) throw new Error(`no declaration of ${name}`);
  const found: string[] = [];
  const visit = (node: ts.Node, path: string[]) => {
    let next = path;
    if (ts.isPropertySignature(node)) {
      const key = node.name.getText(source);
      next = [...path, key];
      const readonly = ts
        .getModifiers(node)
        ?.some((m) => m.kind === ts.SyntaxKind.ReadonlyKeyword);
      if (!readonly) found.push(next.join("."));
    }
    ts.forEachChild(node, (child) => visit(child, next));
  };
  visit(type, []);
  return found;
}

/** Type-checks `probe` with TypeScript 7 in `dir`, as a consumer of the declarations there; its error lines. */
async function consumerErrors(dir: string, probe: string): Promise<string[]> {
  await Bun.write(join(dir, "probe.ts"), probe);
  await Bun.write(
    join(dir, "tsconfig.json"),
    JSON.stringify({
      extends: join(REPO, "tsconfig.base.json"),
      compilerOptions: { noEmit: true, types: ["bun"] },
      files: ["probe.ts"],
    }),
  );
  const result = Bun.spawnSync({
    cmd: [process.execPath, emitterTsc(REPO), "-p", dir, "--pretty", "false"],
    stdout: "pipe",
    stderr: "pipe",
  });
  const output = `${result.stdout.toString()}${result.stderr.toString()}`;
  const errors = output.split("\n").filter((line) => line.includes("error TS"));
  // A tsc that did not run reports no error and must not read as a pass.
  if (result.exitCode !== 0 && errors.length === 0)
    throw new Error(`tsc exited ${result.exitCode}:\n${output}`);
  return errors;
}

/**
 * The work directory. It sits under the repository's `node_modules`, so the
 * declarations' imports of `@bunnery/*` and `bun` resolve as a consumer's
 * do, and it is never in the working tree.
 */
let work: string;

beforeAll(async () => {
  await mkdir(join(REPO, "node_modules", ".cache"), { recursive: true });
  work = await mkdtemp(
    join(REPO, "node_modules", ".cache", "declaration-readonly-"),
  );
});

afterAll(async () => {
  await rm(work, { recursive: true, force: true });
});

describe("the nested readonly TypeScript 7 drops (microsoft/TypeScript#64059)", () => {
  for (const { project, file, name, probe } of CASES) {
    describe(`${project}'s ${name}`, () => {
      let out: string;

      beforeAll(async () => {
        out = join(work, project.replace("/", "-"));
        await emitDeclarations(join(REPO, project), out);
      }, 120_000);

      it("is readonly at every level of its emitted declaration", async () => {
        const text = await Bun.file(join(out, file)).text();
        expect(mutableProperties(text, name)).toEqual([]);
      });

      it("cannot be assigned by a consumer of the declarations", async () => {
        const from = `./${project.replace("/", "-")}/${file.replace(/\.d\.ts$/, ".js")}`;
        expect(await consumerErrors(work, probe(from))).toEqual([]);
      }, 60_000);
    });
  }
});

describe("the same shape without `as const` (negative control)", () => {
  let fixture: string;
  let text: string;

  beforeAll(async () => {
    fixture = join(work, "fixture");
    await Bun.write(
      join(fixture, "tsconfig.build.json"),
      JSON.stringify({
        compilerOptions: {
          declaration: true,
          emitDeclarationOnly: true,
          rootDir: "lib",
          outDir: "dts",
          strict: true,
          target: "esnext",
          module: "esnext",
          moduleResolution: "bundler",
          skipLibCheck: true,
          types: [],
        },
        include: ["lib"],
      }),
    );
    await Bun.write(
      join(fixture, "lib/index.ts"),
      [
        "const leaf: number = 1;",
        "function define<const S extends object>(spec: S): { readonly spec: S } {",
        "  return { spec };",
        "}",
        // `value: leaf`, not the shorthand `{ leaf }`, which keeps it.
        "export const without = define({ inner: { value: leaf } });",
        "export const asserted = define({ inner: { value: leaf } } as const);",
        "",
      ].join("\n"),
    );
    await emitDeclarations(fixture, join(work, "fixture-dts"));
    text = await Bun.file(join(work, "fixture-dts/index.d.ts")).text();
  }, 120_000);

  it("finds the dropped modifier in the declaration (TypeScript 7 still drops it)", () => {
    expect(mutableProperties(text, "without")).toEqual(["spec.inner.value"]);
    expect(mutableProperties(text, "asserted")).toEqual([]);
  });

  it("lets a consumer assign it, which the probe reports", async () => {
    const errors = await consumerErrors(
      work,
      `import { without, asserted } from "./fixture-dts/index.js";
${EQUAL}
same<Equal<typeof without.spec, ReadonlyTwoDeep<typeof without.spec>>>();
// @ts-expect-error a nested property of the spec is readonly
without.spec.inner.value = 2;
same<Equal<typeof asserted.spec, ReadonlyTwoDeep<typeof asserted.spec>>>();
// @ts-expect-error a nested property of the spec is readonly
asserted.spec.inner.value = 2;
`,
    );
    // Both lines about `without`, and nothing about `asserted`.
    expect(errors.map((line) => line.replace(/^.*?error /, ""))).toEqual([
      expect.stringMatching(/^TS2344: Type 'false' does not satisfy/),
      expect.stringMatching(/^TS2578: Unused '@ts-expect-error' directive/),
    ]);
    expect(errors.map((line) => /probe\.ts\((\d+)/.exec(line)?.[1])).toEqual([
      "5",
      "6",
    ]);
  }, 60_000);
});
