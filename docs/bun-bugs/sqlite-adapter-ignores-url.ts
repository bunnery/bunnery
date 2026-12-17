/**
 * `new SQL({ adapter: "sqlite", url })` ignores `url` and opens an in-memory
 * database, with no error: everything written is gone when it closes.
 *
 *   bun docs/bun-bugs/sqlite-adapter-ignores-url.ts
 *
 * Exits 1 while the behaviour is present, 0 once it is fixed.
 */
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { SQL } from "bun";

console.log(`Bun ${Bun.version} (${Bun.revision.slice(0, 8)})`);
const dir = mkdtempSync(join(tmpdir(), "bun-bug-sqlite-url-"));

/** Opens a client, writes one table, and says whether `path` was created. */
async function creates(
  path: string,
  options: Record<string, string>,
): Promise<boolean> {
  const sql = new SQL(options as ConstructorParameters<typeof SQL>[0]);
  await sql.unsafe("CREATE TABLE t (id INTEGER)");
  await sql.close();
  return existsSync(path);
}

const at = (name: string) => join(dir, name);
const named = await creates(at("a.sqlite"), {
  adapter: "sqlite",
  url: `sqlite://${at("a.sqlite")}`,
});
console.log(`${named ? "ok " : "BUG"}  { adapter, url } creates the file: ${named}`);
// The controls: the URL alone, and `filename`, work on every version.
const alone = await creates(at("b.sqlite"), { url: `sqlite://${at("b.sqlite")}` });
console.log(`control  { url } creates the file: ${alone}`);
const file = await creates(at("c.sqlite"), {
  adapter: "sqlite",
  filename: `sqlite://${at("c.sqlite")}`,
});
console.log(`control  { adapter, filename } creates the file: ${file}`);
rmSync(dir, { recursive: true, force: true });
process.exit(named ? 0 : 1);
