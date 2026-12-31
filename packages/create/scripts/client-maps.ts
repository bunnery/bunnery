#!/usr/bin/env bun
/**
 * Writes the typed client's map of each shipped set into
 * `templates/client-maps/<key>.gen.ts`, generated from the set's app made
 * in the repo, so an app made with `--no-install` has the right map before
 * its first install. Each base's own `src/client/api.gen.ts` is the map of
 * the base with nothing added (`common-without-security`,
 * `nest-without-security`), kept equal.
 *
 * ```bash
 * bun scripts/client-maps.ts           # rewrite them
 * bun scripts/client-maps.ts --check   # exit 1 when one is stale
 * ```
 */
import { copyFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import {
  composeInRepo,
  generateClient,
  PACKAGE,
  removeComposed,
  run,
} from "./inRepo";
import { OPTION_SETS, SHIPPED_MAPS } from "./sets";

/** The map file of `key` in the templates. */
export const mapFile = (key: string): string =>
  join(PACKAGE, "templates/client-maps", `${key}.gen.ts`);

/** Each base's own map, which compiles its template in place, by the set whose map it is. */
const BASE_MAPS: Readonly<Record<string, string>> = {
  "common-without-security": join(
    PACKAGE,
    "templates/base-common/src/client/api.gen.ts",
  ),
  "nest-without-security": join(
    PACKAGE,
    "templates/base-nest/src/client/api.gen.ts",
  ),
};

/** Regenerates (or with `check`, compares) every shipped map; resolves the stale ones. */
export async function clientMaps(check: boolean): Promise<string[]> {
  const stale: string[] = [];
  try {
    await eachMap(check, stale);
  } finally {
    removeComposed();
  }
  return stale;
}

/** {@link clientMaps}' work, adding each stale map to `stale`. */
async function eachMap(check: boolean, stale: string[]): Promise<void> {
  for (const key of SHIPPED_MAPS) {
    const set = OPTION_SETS.find((one) => one.key === key);
    if (!set) throw new Error(`no option set ${key}`);
    const app = await composeInRepo(set, "maps");
    const generated = join(app, "src/client/api.gen.ts");
    const result = await run(generateClient(app), app);
    if (result.code !== 0)
      throw new Error(`${key}: bun-client generate failed:\n${result.output}`);
    const base = BASE_MAPS[key];
    const targets = base ? [mapFile(key), base] : [mapFile(key)];
    for (const target of targets) {
      const fresh =
        existsSync(target) &&
        readFileSync(target, "utf8") === readFileSync(generated, "utf8");
      if (fresh) continue;
      stale.push(target);
      if (!check) copyFileSync(generated, target);
    }
  }
}

if (import.meta.main) {
  const check = process.argv.includes("--check");
  const stale = await clientMaps(check);
  // eslint-disable-next-line no-console -- a command reports what it did
  for (const file of stale) console.log(`${check ? "stale" : "wrote"} ${file}`);
  if (check && stale.length > 0) {
    // eslint-disable-next-line no-console -- a command reports what it did
    console.log(
      "Run `bun scripts/client-maps.ts` in packages/create to rewrite them.",
    );
    process.exitCode = 1;
  }
}
