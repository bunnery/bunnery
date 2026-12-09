/**
 * The negative control for `compile.test.ts`: `@nestjs/common` read through
 * `createRequire(import.meta.url)`, as @bunnery/nest's probes read the
 * installed Nest before. `bun build --compile` leaves that call to run time
 * (oven-sh/bun#50327), so the executable must fail to find the package.
 */
import { createRequire } from "node:module";

const common = createRequire(import.meta.url)("@nestjs/common") as Record<
  string,
  unknown
>;
console.log(typeof common.Controller);
