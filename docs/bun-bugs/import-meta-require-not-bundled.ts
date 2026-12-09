/**
 * `bun build` bundles `require("../data.json")` but leaves
 * `import.meta.require("../data.json")` to run time, so an executable built
 * with `bun build --compile` cannot find the file when it runs away from the
 * source tree (oven-sh/bun#50327). `--compile --aot` bundles both.
 *
 *   bun docs/bun-bugs/import-meta-require-not-bundled.ts
 *
 * Builds a two-line program with `--compile`, runs it from an empty
 * directory and prints what it saw. Exits 1 while the bug is present, 0 once
 * both reads succeed.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";
import process from "node:process";

console.log(`Bun ${Bun.version} (${Bun.revision})`);

const source = mkdtempSync(join(os.tmpdir(), "imr-source-"));
const elsewhere = mkdtempSync(join(os.tmpdir(), "imr-run-"));
try {
  mkdirSync(join(source, "sub"));
  writeFileSync(join(source, "data.json"), '{"version":"9.9.9"}');
  writeFileSync(
    join(source, "sub", "main.ts"),
    [
      'console.log("require:", require("../data.json").version);',
      'console.log("import.meta.require:", import.meta.require("../data.json").version);',
    ].join("\n"),
  );
  const outfile = join(source, "main");
  const built = Bun.spawnSync(
    [process.execPath, "build", "--compile", "sub/main.ts", "--outfile", outfile],
    { cwd: source, stdout: "pipe", stderr: "pipe" },
  );
  if (built.exitCode !== 0) {
    console.log(`build failed:\n${built.stderr.toString()}`);
    process.exit(1);
  }
  const ran = Bun.spawnSync([outfile], {
    cwd: elsewhere,
    stdout: "pipe",
    stderr: "pipe",
  });
  const out = `${ran.stdout.toString()}${ran.stderr.toString()}`.trim();
  console.log(out);
  const ok = out.includes("import.meta.require: 9.9.9");
  console.log(ok ? "both reads bundled" : "import.meta.require was not bundled");
  process.exit(ok ? 0 : 1);
} finally {
  rmSync(source, { recursive: true, force: true });
  rmSync(elsewhere, { recursive: true, force: true });
}
