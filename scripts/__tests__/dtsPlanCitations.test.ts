import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { DECLARATION_PLAN_CITATION, planCitations } from "../docsCheck";
import type { DeclarationScan } from "../dtsPlanCitations";
import {
  emitterTsc,
  packageNames,
  REPO,
  scanProject,
  scanProjects,
} from "../dtsPlanCitations";

/**
 * The declarations every package ships in `dts/` cite no plan (#1047). tsc
 * copies an exported declaration's JSDoc into them, and an editor shows it on
 * hover; a plain `//` comment, or JSDoc on something not exported, never
 * reaches them. Each package's declarations are emitted into a temporary
 * directory with its own `tsconfig.build.json` and removed after.
 */

/**
 * Packages whose JSDoc is still being reworded elsewhere, and so still cite
 * plans in `dts/`. Each is expected to fail the scan: once one is clean, the
 * test says so, and it moves off this list into the strict check.
 */
const KNOWN_CITING: readonly string[] = [];

describe("DECLARATION_PLAN_CITATION (negative control)", () => {
  it("finds each kind of citation", () => {
    const cited = [
      " * on a Nest application (bun-security plan §3.5).",
      " * the write-side tag fence (§3.6): refuse a write",
      " * Default `off` (Q17).",
      " * marked stale (a soft purge, R21).",
      " * the guard's option (plan Q-C2).",
      " * a sibling service's identity (layers.md L2.4).",
      " * see `docs/plans/bun-auth/README.md` §9.",
      " * measured in the sub-plan's evidence, E16.",
      " * agent keys (PR-CP4), alert channels",
      " * BunValidate for NestJS (PR V7a):",
      " * The boot self-test (D25).",
      " * One field (decision D7 of the design).",
      " * a DTO class (AD (b2)) validates",
      " * CP3's checkpoint sink",
      " * What a passing body is sent as (V13):",
      " * gateway validation is V9's.",
      " * `DevTypesModule` (N-D6):",
    ];
    for (const line of cited) {
      expect([line, DECLARATION_PLAN_CITATION.test(line)]).toEqual([
        line,
        true,
      ]);
    }
  });

  it("passes RFC sections, shipped documents and ordinary prose", () => {
    const plain = [
      " * `s-maxage` (RFC 9111 §5.2.2.10), in seconds.",
      " * the header names it (RFC 9842 §2.2, §4 and §5).",
      " * `us-east-1`, say, or `auto` on Cloudflare R2.",
      ' * Redaction (`docs/providers/security.md`, "What redaction does").',
      " * See `guides/jobs.md` and the README.md.",
      " * running in a V8 isolate (a Cloudflare Worker).",
      " * Implements Standard Schema V1, so it can be handed on.",
      " * Cloudflare D1's REST API, or S3's.",
      " * const plan = await driver.syncSchema({ dryRun: true });",
    ];
    expect(planCitations(plain.join("\n"), DECLARATION_PLAN_CITATION)).toEqual(
      [],
    );
  });
});

describe("the scan of an emitted project (negative control)", () => {
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "dts-plan-citations-fixture-"));
    await Bun.write(
      join(dir, "tsconfig.build.json"),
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
      join(dir, "lib/index.ts"),
      [
        "// A plain comment may cite plan §3.5: it never reaches dts/.",
        "/** Not exported, so its JSDoc (storage.md §4) never ships. */",
        "function internal(): number {",
        "  return 1;",
        "}",
        "",
        "/** The answer (plan §3.5), and RFC 9111 §5.2 is fine. */",
        "export function answer(): number {",
        "  return internal() + 41;",
        "}",
        "",
        "/** A clean one. */",
        "export const clean = 1;",
        "",
      ].join("\n"),
    );
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("finds the exported JSDoc's citation and nothing else", async () => {
    const scan = await scanProject(dir);
    expect(scan.files).toBe(1);
    expect(scan.citations).toEqual([
      "index.d.ts:1: /** The answer (plan §3.5), and RFC 9111 §5.2 is fine. */",
    ]);
    // scanProject runs tsc: about 2 s on an idle machine with TypeScript 6,
    // over bun:test's 5 s default at a load of 25 (failed twice so); it is
    // TypeScript 7's now, and still gets a minute.
  }, 60_000);

  it("emits with the TypeScript 7 that build-declarations.ts uses", async () => {
    const tsc = emitterTsc(dir);
    const version = Bun.spawnSync({
      cmd: [process.execPath, tsc, "--version"],
      stdout: "pipe",
    }).stdout.toString();
    expect(version).toMatch(/^Version 7\./);
    // The fixture resolves no typescript-7 of its own: the repository's.
    expect(tsc.startsWith(join(REPO, "node_modules"))).toBe(true);
  }, 60_000);

  it("never leaves a dts/ behind in the project", async () => {
    expect(await Bun.file(join(dir, "dts/index.d.ts")).exists()).toBe(false);
  });
});

describe("every package's dts/ cites no plan (#1047)", () => {
  let names: string[];
  let scans: Map<string, DeclarationScan>;

  beforeAll(async () => {
    names = await packageNames();
    const results = await scanProjects(
      names.map((name) => join(REPO, "packages", name)),
    );
    scans = new Map(names.map((name, index) => [name, results[index]!]));
  }, 300_000);

  it("scans every package, and each emitted declarations", () => {
    expect(names.length).toBeGreaterThanOrEqual(11);
    for (const known of KNOWN_CITING) {
      expect(names).toContain(known);
    }
    for (const [name, scan] of scans) {
      expect([name, scan.files > 0]).toEqual([name, true]);
    }
  });

  it("no package outside the known list cites a plan", () => {
    const found = [...scans]
      .filter(([name]) => !KNOWN_CITING.includes(name))
      .flatMap(([name, scan]) =>
        scan.citations.map((line) => `packages/${name}/dts/${line}`),
      );
    expect(found).toEqual([]);
  });

  it("each package on the known list still cites one (else move it off the list)", () => {
    for (const name of KNOWN_CITING) {
      expect([name, scans.get(name)!.citations.length > 0]).toEqual([
        name,
        true,
      ]);
    }
  });
});
