/**
 * The pages' code, held to the repo's (src/snippets.ts): a block with `from`
 * equals its file, every other `ts` block compiles, and nothing is untested.
 *   bun run snippets            report what differs
 *   bun run snippets --write    copy each file's text into its page
 */
import process from "node:process";
import { checkSnippets } from "../src/snippets";

const start = performance.now();
const write = Bun.argv.includes("--write");
const report = await checkSnippets({ write });
for (const page of report.written) console.log(`wrote ${page}`);
const took = `${Math.round(performance.now() - start)} ms`;
if (report.problems.length > 0) {
  console.error(
    `${report.problems.join("\n")}\n\n${report.problems.length} to fix (${took}).`,
  );
  process.exit(1);
}
console.log(
  `${report.quoted} blocks equal their files, ${report.compiled} compiled on their own, no problems (${took})`,
);
