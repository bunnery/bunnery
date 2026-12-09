/**
 * Writes the site to `dist/`, and refuses to when the audit finds a problem.
 *   bun run build                  a test copy, which search engines leave alone
 *   bun run build --production     the live site
 */
import { rm } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { audit, llmsSizes } from "../src/audit";
import { buildSite, closeSearch } from "../src/build";

const home = join(import.meta.dir, "..");
const start = performance.now();
const production = Bun.argv.includes("--production");
const files = await buildSite({ production });
await closeSearch();
const problems = await audit(files, {
  production,
  published: (await Bun.file(join(home, "published.json")).json()) as string[],
});
if (problems.length > 0) {
  console.error(
    `${problems.join("\n")}\n\nNothing was written: ${problems.length} to fix.`,
  );
  process.exit(1);
}
const dist = join(home, "dist");
await rm(dist, { recursive: true, force: true });
for (const [name, content] of files) await Bun.write(join(dist, name), content);
const pages = [...files.keys()].filter((name) =>
  name.endsWith("index.html"),
).length;
console.log(
  `${pages} pages, ${files.size} files in dist/, no problems, ${Math.round(performance.now() - start)} ms`,
);
// Reported, not refused: how much an AI assistant has to read.
const sizes = llmsSizes(files);
console.log(
  `Files for AI assistants, largest first:\n  ${sizes.slice(0, 4).join("\n  ")}\n  and ${sizes.length - 4} more under them`,
);
