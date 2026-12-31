/**
 * Follows each page as a reader would (src/pages.ts): runs its commands in a
 * fresh folder, with this checkout's packages, and compares what they print
 * with its "You should see" blocks.
 *   bun run pages                          every page
 *   bun run pages security/quick-start     one page, or a section: security
 *   --dir <folder>      where runs are made (default ../_scratch/bunnery/docs-pages
 *                       beside the checkout, or DOCS_PAGES_DIR); each is removed after
 *   --content <folder>  another folder of pages, such as a copy with a change planted
 *   --jobs <n>          runs at once (default 4)
 */
import { resolve } from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";
import { checkPages } from "../src/pages";

const { values, positionals } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    dir: { type: "string" },
    content: { type: "string" },
    jobs: { type: "string" },
  },
  allowPositionals: true,
});
const start = performance.now();
const dir = values.dir ?? Bun.env.DOCS_PAGES_DIR;
const results = await checkPages({
  only: positionals,
  root: dir === undefined ? undefined : resolve(dir),
  content: values.content === undefined ? undefined : resolve(values.content),
  jobs: values.jobs === undefined ? undefined : Number(values.jobs),
});
const failed = results.filter((result) => result.failed > 0).length;
const took = `${((performance.now() - start) / 1000).toFixed(1)} s`;
if (results.length === 0) {
  console.error(`No page matches ${positionals.join(", ")}.`);
  process.exit(1);
}
const skipped = results.reduce((sum, result) => sum + result.skipped, 0);
const outside = results.filter((result) => result.skipped > 0).length;
console.log(
  `\n${results.length} pages, ${failed} failed, ${results.reduce((sum, result) => sum + result.checked, 0)} results checked, ${skipped} blocks skipped for outside services on ${outside} pages (${took})`,
);
process.exit(failed > 0 ? 1 : 0);
