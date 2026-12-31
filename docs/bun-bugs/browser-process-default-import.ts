/**
 * A browser build refuses `import process from "node:process"`: "Browser
 * polyfill for module "node:process" doesn't have a matching export named
 * "default"" (oven-sh/bun#51904). The namespace and named forms build.
 *
 *   bun docs/bun-bugs/browser-process-default-import.ts
 *
 * Builds three one-line modules for the browser in a temporary directory and
 * prints each result. Exits 1 while the default import fails, 0 once it
 * builds.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";

console.log(`Bun ${Bun.version} (${Bun.revision})`);

const dir = mkdtempSync(join(tmpdir(), "bun-browser-process-"));
const forms: Record<string, string> = {
  default: 'import process from "node:process";\nexport const tick = typeof process.nextTick;\n',
  // The controls: the same module, imported another way.
  namespace: 'import * as process from "node:process";\nexport const tick = typeof process.nextTick;\n',
  named: 'import { nextTick } from "node:process";\nexport const tick = typeof nextTick;\n',
};
const built: Record<string, boolean> = {};
try {
  for (const [name, source] of Object.entries(forms)) {
    const file = join(dir, `${name}.ts`);
    writeFileSync(file, source);
    const result = await Bun.build({
      entrypoints: [file],
      target: "browser",
      throw: false,
    });
    built[name] = result.success;
    console.log(
      `${name}: ${result.success ? "builds" : `fails: ${result.logs.map(String).join("; ")}`}`,
    );
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
process.exit(built.default === true ? 0 : 1);
