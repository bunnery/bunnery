/**
 * On a pipe, `process.stdout.writableLength` reads 0 and `writableNeedDrain`
 * false while a large write is still pending, and an empty `write("", cb)`
 * calls back before it is flushed, so `process.exit()` after either check
 * cuts the output off (oven-sh/bun#46187, commented; Node reports the
 * pending bytes and delivers them all).
 *
 *   bun docs/bun-bugs/stdout-pipe-pending-write-unseen.ts
 *
 * Runs itself as a child with stdout piped, three times, and counts the
 * bytes that arrive. Exits 1 while any run loses bytes, 0 once all arrive.
 */
import process from "node:process";

const SIZE = 4 * 1024 * 1024 + 1;

if (process.argv[2] === "child") {
  process.stdout.write(`${"x".repeat(SIZE - 1)}\n`);
  console.error(
    JSON.stringify({
      writableLength: process.stdout.writableLength,
      writableNeedDrain: process.stdout.writableNeedDrain,
    }),
  );
  // The usual ways to wait before exiting:
  if (process.stdout.writableLength > 0)
    await new Promise((resolve) => process.stdout.once("drain", resolve));
  await new Promise((resolve) => process.stdout.write("", resolve));
  process.exit(0);
}

console.log(`Bun ${Bun.version} (${Bun.revision})`);
let lost = 0;
for (let run = 1; run <= 3; run++) {
  const child = Bun.spawn([process.execPath, import.meta.path, "child"], {
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, err] = await Promise.all([
    new Response(child.stdout).arrayBuffer(),
    new Response(child.stderr).text(),
  ]);
  await child.exited;
  console.log(
    `run ${run}: ${out.byteLength} of ${SIZE} bytes arrived; the child saw ${err.trim()}`,
  );
  if (out.byteLength !== SIZE) lost++;
}
process.exit(lost === 0 ? 0 : 1);
