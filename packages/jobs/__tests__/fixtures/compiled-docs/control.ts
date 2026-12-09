/**
 * The negative control for `api/compiled.test.ts`: the package's
 * `package.json` read with `import.meta.require`, as @bunnery/jobs read it
 * before. `bun build --compile` leaves that call to run time
 * (oven-sh/bun#50327), so the executable must fail to find the file.
 */
const manifest = import.meta.require("../../../package.json") as {
  version: string;
};
console.log(manifest.version);
