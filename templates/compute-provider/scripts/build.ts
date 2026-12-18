#!/usr/bin/env bun
/**
 * Builds what the package ships (run on `prepack`): `dist/index.js`, one
 * bundle of `src/` with @bunnery/jobs left external (it is a peer), and
 * `dist/*.d.ts` from `tsc`.
 *
 * The declarations come from TypeScript 7's `tsc`, the native compiler: the
 * `typescript-7` devDependency (`npm:typescript@7.x`). `typescript` (6) stays
 * beside it for `scripts/check-types.ts`, which reads files with TypeScript's
 * compiler API, and TypeScript 7 ships none. Its `tsc` is found by path: both
 * packages name their bin `tsc`, so `bun x tsc` would pick one of them.
 *
 * ```bash
 * bun scripts/build.ts
 * ```
 */
import { rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import process from "node:process";

const root = join(import.meta.dir, "..");
const dist = join(root, "dist");

await rm(dist, { recursive: true, force: true });

const bundle = await Bun.build({
  entrypoints: [join(root, "src/index.ts")],
  outdir: dist,
  target: "bun",
  format: "esm",
  packages: "external",
});
if (!bundle.success) {
  for (const log of bundle.logs) console.error(log);
  process.exit(1);
}

/** TypeScript 7's `tsc`, from its manifest: its `exports` do not expose the bin. */
const manifestPath = createRequire(join(root, "package.json")).resolve(
  "typescript-7/package.json",
);
const manifest = (await Bun.file(manifestPath).json()) as {
  version: string;
  bin: { tsc: string };
};
if (!manifest.version.startsWith("7.")) {
  console.error(`typescript-7 must be TypeScript 7, found ${manifest.version}`);
  process.exit(1);
}
const declarations = Bun.spawnSync({
  cmd: [
    process.execPath,
    join(dirname(manifestPath), manifest.bin.tsc),
    "-p",
    "tsconfig.build.json",
  ],
  cwd: root,
  stdout: "inherit",
  stderr: "inherit",
});
if (declarations.exitCode !== 0) {
  console.error("tsc failed: dist/ has the bundle but not every declaration");
  process.exit(1);
}
console.log(
  `built ${bundle.outputs.length} bundle file(s) and the declarations in dist/`,
);
