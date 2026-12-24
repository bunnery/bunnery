/**
 * Each UI's entry module today, built the way `budget.test.ts` builds it
 * (the kit's `buildAssets`), against its budget: the headroom a message
 * layer and English catalogue spend. Run from the repository root:
 *   bun docs/plans/bun-ui/evidence/i18n/ui-sizes.ts
 */
import { gzipSync } from "node:zlib";
import { buildAssets, uiEntry } from "../../../../../packages/ui/lib/kit/assets";

const BUDGET: Record<string, [number, number]> = {
  jobs: [348 * 1024, 112 * 1024],
  security: [370 * 1024, 119 * 1024],
  docs: [365 * 1024, 114 * 1024],
};
const kib = (n: number) => `${(n / 1024).toFixed(1)} KiB`;
console.log(`UI entry modules, ${new Date().toISOString().slice(0, 10)}, Bun ${Bun.version}\n`);
console.log("ui         entry       gzip   | budget      gzip     | headroom (gzip)");
for (const [ui, [bytes, gz]] of Object.entries(BUDGET)) {
  const assets = await buildAssets({ entry: uiEntry(ui) });
  const entry = assets.files.get(assets.entry.js)!;
  const raw = entry.body;
  const g = gzipSync(raw, { level: 9 }).length;
  const chunks = [...assets.files.values()].filter((f) => f.name.endsWith(".js") && f.name !== assets.entry.js);
  console.log(`${ui.padEnd(9)} ${kib(raw.length).padStart(10)} ${kib(g).padStart(9)}  | ${kib(bytes).padStart(10)} ${kib(gz).padStart(9)} | ${kib(gz - g).padStart(9)}   (${chunks.length} other chunks, ${kib(chunks.reduce((s, c) => s + c.body.length, 0))})`);
}
