/**
 * The negative control for `compile.test.ts`: a dependency's file loaded by
 * a path resolved at run time, which a compiled executable cannot follow (as
 * @bunnery/common once loaded routejs's `route.mjs`). Built the same way as
 * `app.ts`, it must fail to start.
 */
import mime from "mime";

// Imported statically, so the package is in the executable and only the
// file resolved below is missing.
console.log(typeof mime);
const target = Bun.resolveSync("mime/package.json", import.meta.dir);
// eslint-disable-next-line @typescript-eslint/no-require-imports
const loaded = require(target) as unknown;
console.log(typeof loaded);
