/**
 * The negative control for `compile.test.ts`: routejs's `route.mjs` loaded by
 * the computed path @bunnery/common used before, which a compiled executable
 * cannot follow. Built the same way as `app.ts`, it must fail to start.
 */
import path from "node:path";
import { Router } from "@routejs/router";

// Imported statically, as @bunnery/common imports it, so the package is in
// the executable and only the computed path below is missing.
console.log(typeof Router);
const routeModulePath = path.join(
  path.dirname(Bun.resolveSync("@routejs/router", import.meta.dir)),
  "./src/route.mjs",
);
// eslint-disable-next-line @typescript-eslint/no-require-imports
const loaded = require(routeModulePath) as { default: unknown };
console.log(typeof loaded.default);
