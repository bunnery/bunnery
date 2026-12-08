/**
 * Prints the build's moved pages as an nginx `map` include:
 * `bun deploy/nginx/map.ts [dist] > redirects.map`. See `site.conf`.
 */
import { join } from "node:path";

const dist = Bun.argv[2] ?? join(import.meta.dir, "../../dist");
const rules = await Bun.file(join(dist, "_redirects")).text();
for (const line of rules.split("\n")) {
  const [from, to] = line.trim().split(/\s+/);
  if (from?.startsWith("/") && to !== undefined) console.log(`${from} ${to};`);
}
