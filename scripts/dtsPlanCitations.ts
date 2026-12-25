/**
 * The declarations a package ships in `dts/` cite no plan (#1047): tsc
 * copies an exported declaration's JSDoc into them, and an editor shows it on
 * hover, so "(plan §3.5)", "(§3.6)" or "PR-AN" there reaches a reader who has
 * none of those documents. The rule is CLAUDE.md's "No internal references in
 * public documentation".
 *
 * ```bash
 * bun scripts/dtsPlanCitations.ts                 # every package
 * bun scripts/dtsPlanCitations.ts bun-sql bun-jobs
 * ```
 *
 * Each package's declarations are emitted with its own
 * `tsconfig.build.json`, the config `bun run build:types` uses, into a
 * temporary directory that is removed afterwards: the package's own `dts/`
 * (gitignored, and what a pack in progress may be reading) is never touched.
 * Only JSDoc reaches a declaration, so a plain `//` comment may keep its
 * citation. `scripts/__tests__/dtsPlanCitations.test.ts` runs it for every
 * package in `bun run test:scripts`.
 */
import { readFileSync } from "node:fs";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import process from "node:process";
import { DECLARATION_PLAN_CITATION, planCitations } from "./docsCheck";

/** The repository root. */
export const REPO = resolve(import.meta.dir, "..");

/** Every published package's directory name under `packages/`. */
export async function packageNames(): Promise<string[]> {
  const entries = await readdir(join(REPO, "packages"), {
    withFileTypes: true,
  });
  const names: string[] = [];
  for (const entry of entries) {
    if (
      entry.isDirectory() &&
      (await Bun.file(
        join(REPO, "packages", entry.name, "tsconfig.build.json"),
      ).exists())
    ) {
      names.push(entry.name);
    }
  }
  return names.sort();
}

/**
 * The `tsc` of the TypeScript 7 that `build-declarations.ts` emits with: the
 * `typescript-7` devDependency the project at `dir` resolves (the
 * repository's when it resolves none). Found by path from its manifest, as
 * its `exports` do not expose the bin.
 */
export function emitterTsc(dir: string): string {
  let manifestPath: string;
  try {
    manifestPath = createRequire(join(dir, "package.json")).resolve(
      "typescript-7/package.json",
    );
  } catch {
    manifestPath = createRequire(join(REPO, "package.json")).resolve(
      "typescript-7/package.json",
    );
  }
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
    version: string;
    bin: { tsc: string };
  };
  if (!manifest.version.startsWith("7."))
    throw new Error(
      `typescript-7 must be TypeScript 7, found ${manifest.version} at ${manifestPath}`,
    );
  return join(dirname(manifestPath), manifest.bin.tsc);
}

/**
 * Emits the declarations of the project at `projectDir` (its
 * `tsconfig.build.json`) into `outDir`, without the maps, with the
 * TypeScript 7 `bun run build:types` uses ({@link emitterTsc}). Rejects with
 * tsc's output when it fails.
 */
export async function emitDeclarations(
  projectDir: string,
  outDir: string,
): Promise<void> {
  const tsc = emitterTsc(projectDir);
  const child = Bun.spawn({
    cmd: [
      process.execPath,
      tsc,
      "-p",
      "tsconfig.build.json",
      "--outDir",
      outDir,
      "--declarationMap",
      "false",
      "--pretty",
      "false",
    ],
    cwd: projectDir,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (exitCode !== 0) {
    throw new Error(
      `tsc -p tsconfig.build.json failed in ${projectDir}:\n${stdout}${stderr}`,
    );
  }
}

/** Every `.d.ts` under `dir`, relative to it. */
async function declarationFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".d.ts"))
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)))
    .sort();
}

/** The citations in the declarations under `dir`, as `<file>:<line>: <text>`. */
export async function citationsIn(dir: string): Promise<string[]> {
  const found: string[] = [];
  for (const file of await declarationFiles(dir)) {
    const text = await Bun.file(join(dir, file)).text();
    for (const line of planCitations(text, DECLARATION_PLAN_CITATION)) {
      found.push(`${file}:${line}`);
    }
  }
  return found;
}

/** What one project's declarations cite: how many files were emitted, and each citation. */
export interface DeclarationScan {
  /** The `.d.ts` files emitted; a scan of none proves nothing. */
  files: number;
  /** Each citation, `<file>:<line>: <text>`, the file relative to `dts/`. */
  citations: string[];
}

/** Emits `projectDir`'s declarations into a temporary directory, scans them and removes it. */
export async function scanProject(
  projectDir: string,
): Promise<DeclarationScan> {
  const outDir = await mkdtemp(join(tmpdir(), "dts-plan-citations-"));
  try {
    await emitDeclarations(projectDir, outDir);
    // @bunnery/ui also ships declarations generated from `app/` for its docs
    // embed, whose JSDoc a host's editor shows as well.
    const embed = join(projectDir, "scripts", "build-declarations-embed.ts");
    if (await Bun.file(embed).exists()) {
      const { emitEmbedDeclarations } = (await import(embed)) as {
        emitEmbedDeclarations: (
          outDir: string,
          options?: { maps?: boolean },
        ) => Promise<unknown>;
      };
      await emitEmbedDeclarations(outDir, { maps: false });
    }
    return {
      files: (await declarationFiles(outDir)).length,
      citations: await citationsIn(outDir),
    };
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
}

/**
 * Scans every project in `dirs`, at most `concurrency` tsc runs at a time
 * (each is a process of its own, and the largest takes a few seconds and
 * several hundred MB), answering in `dirs`' order.
 */
export async function scanProjects(
  dirs: readonly string[],
  concurrency = 4,
): Promise<DeclarationScan[]> {
  const results: DeclarationScan[] = Array.from({ length: dirs.length });
  let next = 0;
  async function lane(): Promise<void> {
    while (next < dirs.length) {
      const index = next++;
      results[index] = await scanProject(dirs[index]!);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(concurrency, dirs.length) }, lane),
  );
  return results;
}

if (import.meta.main) {
  const names =
    process.argv.length > 2 ? process.argv.slice(2) : await packageNames();
  const scans = await scanProjects(
    names.map((name) => join(REPO, "packages", name)),
  );
  let total = 0;
  names.forEach((name, index) => {
    const scan = scans[index]!;
    total += scan.citations.length;
    console.log(
      `${name}: ${scan.citations.length} citation(s) in ${scan.files} declarations`,
    );
    for (const line of scan.citations) {
      console.log(`  packages/${name}/dts/${line}`);
    }
  });
  process.exit(total === 0 ? 0 : 1);
}
