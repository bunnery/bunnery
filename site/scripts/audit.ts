/** `bun run audit`: looks again at what `dist/` holds. Add `--production` for a live build. */
import { join } from "node:path";
import process from "node:process";
import { audit } from "../src/audit";
import { readFiles } from "../src/serve";

const home = join(import.meta.dir, "..");
const problems = await audit(await readFiles(join(home, "dist")), {
  production: Bun.argv.includes("--production"),
  published: (await Bun.file(join(home, "published.json")).json()) as string[],
});
console.log(
  problems.length > 0 ? problems.join("\n") : "No problems in dist/.",
);
process.exit(problems.length > 0 ? 1 : 0);
