/**
 * `--base nest`: the typed client a Nest app generates is the common app's,
 * route for route, for every set of packages.
 *
 * ```bash
 * bun 04-nest/client.ts
 * ```
 *
 * - **The same client on either base**: for each set, a Nest app and a
 *   common app are made with the same packages, and each runs its own
 *   `bun run gen:client` (`bun-client generate --module src/app.ts --export
 *   createApp`, or with ui `src/documents.ts`, which leaves the admin routes
 *   out), which documents the routes `createApp()` registers. The two
 *   `src/client/api.gen.ts` files are equal byte for byte: the same routes,
 *   the same request and answer types, the same `typesHash`. So a frontend
 *   written against one works against the other.
 * - **Each app runs its own `check:client`** on what it generated, which
 *   passes.
 * - **The negative control**: two sets whose routes differ (with security
 *   and without, so with `POST /login` and without) generate different
 *   maps, so an equality here is not two empty files agreeing.
 * - The apps are made in temporary folders with this repository's packages
 *   linked in (nothing is installed), and removed at the end.
 */
import type { ModuleName } from "@bunnery/create";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import { makeApp } from "../shared/app";

title("--base nest: the same typed client as the common base");

/** The sets compared: their packages, and the parts of the core left out. */
const SETS: { modules: ModuleName[]; without: "security"[] }[] = [
  { modules: [], without: [] },
  { modules: [], without: ["security"] },
  { modules: ["jobs"], without: [] },
  { modules: ["cache"], without: [] },
  { modules: ["sql"], without: [] },
  { modules: ["jobs", "cache", "sql"], without: [] },
  { modules: ["auth"], without: [] },
  { modules: ["auth"], without: ["security"] },
  { modules: ["encryption"], without: [] },
  { modules: ["ui"], without: [] },
  { modules: ["jobs", "ui"], without: [] },
  { modules: ["jobs", "ui"], without: ["security"] },
];

/** Runs `script` in `dir` as a user does (`bun run <script>`); resolves its exit code and output. */
async function script(
  dir: string,
  name: string,
): Promise<{ code: number; output: string }> {
  const proc = Bun.spawn([process.execPath, "run", name], {
    cwd: dir,
    env: { ...process.env, LOG_LEVEL: "warn", NO_COLOR: "1" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { code, output: out + err };
}

/** Makes the set's app on `base`, generates its client, and resolves the map. */
async function generated(
  base: "common" | "nest",
  set: (typeof SETS)[number],
): Promise<string> {
  const app = await makeApp({
    base,
    modules: set.modules,
    without: set.without,
  });
  try {
    const gen = await script(app.dir, "gen:client");
    if (gen.code !== 0) show(`${base}: gen:client`, gen.output.slice(-2000));
    const again = await script(app.dir, "check:client");
    check(
      `${base}: gen:client, then check:client`,
      gen.code === 0 && again.code === 0,
      again.output.slice(-2000),
    );
    return readFileSync(join(app.dir, "src/client/api.gen.ts"), "utf8");
  } finally {
    app.remove();
  }
}

const maps = new Map<string, string>();
for (const set of SETS) {
  const label = [
    set.modules.length === 0 ? "no package" : `--with ${set.modules.join(",")}`,
    ...set.without.map((part) => `--without ${part}`),
  ].join(" ");
  step(label);
  const nest = await generated("nest", set);
  const common = await generated("common", set);
  const routes = nest.match(/^ {2}"[A-Z]+ [^"]+": \{$/gm) ?? [];
  show("routes", [...new Set(routes.map((line) => line.trim().slice(1, -4)))]);
  checkEqual("the Nest app's map is the common app's", nest, common);
  maps.set(label, nest);
}

step("negative control: different routes, different maps");
const [withSecurity, without] = [...maps.values()];
check("with security and without, the maps differ", withSecurity !== without);

summary();
