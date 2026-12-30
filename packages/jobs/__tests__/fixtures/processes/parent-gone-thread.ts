import process from "node:process";

/**
 * A process whose `Worker` thread starts a child-process run and then ends,
 * while the process itself lives on. On Linux a child that asked the kernel
 * to die with its parent would die with that thread, since the signal
 * follows the thread that started it; this child must not. The process
 * prints the child's pid and whether it still runs a second after the
 * `Worker` closed, then waits to be killed.
 */

// The thread reads this process's environment, as a `Worker` does by default.
const worker = new Worker(
  new URL("./parent-gone-thread-worker.ts", import.meta.url).href,
);
await new Promise((resolve) => {
  worker.addEventListener("close", resolve);
});
const report = Bun.file(process.env.REPORT_FILE ?? "");
const child: unknown = JSON.parse(await report.text());
const pid =
  typeof child === "object" &&
  child !== null &&
  "pid" in child &&
  typeof child.pid === "number"
    ? child.pid
    : 0;
await Bun.sleep(1_000);
let alive = true;
try {
  process.kill(pid, 0);
  const status = await Bun.file(`/proc/${pid}/status`)
    .text()
    .catch(() => "");
  alive = !/^State:\s+Z/m.test(status);
} catch {
  alive = false;
}
console.log(JSON.stringify({ pid, alive }));
await Bun.sleep(60_000);
