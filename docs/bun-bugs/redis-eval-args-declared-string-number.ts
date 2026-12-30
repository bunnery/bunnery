/**
 * Bun's `RedisClient` sends a `Uint8Array` argument of `eval`/`evalsha` as
 * its bytes, unchanged, but `bun-types` before 1.5.0 declares those
 * arguments as `(string | number)[]`, so passing the bytes is a type error
 * (TS2345) although it works.
 *
 *   bun docs/bun-bugs/redis-eval-args-declared-string-number.ts
 *   REDIS_URL=redis://127.0.0.1:6379/15 bun docs/bun-bugs/redis-eval-args-declared-string-number.ts
 *
 * Reads the `bun-types` installed beside this file. With `REDIS_URL` it also
 * shows the run-time half (one read-only `EVAL`). Exits 1 while the
 * declarations refuse bytes, 0 once they accept them.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import process from "node:process";
import { RedisClient } from "bun";

console.log(`Bun ${Bun.version} (${Bun.revision.slice(0, 8)})`);
const manifest = createRequire(import.meta.path).resolve(
  "bun-types/package.json",
);
const version: string = JSON.parse(readFileSync(manifest, "utf8")).version;
const declarations = readFileSync(
  join(dirname(manifest), "redis.d.ts"),
  "utf8",
);
/** The parameter list of a method declared as `name(`, up to its `): Promise`. */
function parameters(name: string): string {
  const start = declarations.indexOf(`    ${name}(`);
  return start === -1
    ? ""
    : declarations.slice(start, declarations.indexOf("): Promise", start));
}
const refused = ["eval", "evalsha"].filter(
  (name) => !parameters(name).includes("KeyLike"),
);
console.log(
  `bun-types ${version}: eval/evalsha arguments ${refused.length === 0 ? "accept KeyLike (Uint8Array included)" : `are (string | number)[] in ${refused.join(", ")}`}`,
);

const url = process.env.REDIS_URL;
if (url !== undefined) {
  const redis = new RedisClient(url);
  const bytes = new Uint8Array([0x00, 0xff, 0x80, 0x41]);
  // The call the declarations refuse before 1.5.0, made through a variable
  // the checker does not see the elements of.
  const args: (string | number)[] = [];
  Reflect.apply(Array.prototype.push, args, [bytes]);
  const reply = await redis.eval(
    "return {string.len(ARGV[1]), string.byte(ARGV[1], 1, -1)}",
    0,
    ...args,
  );
  console.log(`run time: the script saw ${JSON.stringify(reply)} (length, then each byte: 4, 0, 255, 128, 65 is the bytes unchanged)`);
  redis.close();
}
process.exit(refused.length === 0 ? 0 : 1);
