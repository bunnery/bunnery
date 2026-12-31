import { BunQueue } from "@bunnery/jobs";

const imports = new BunQueue<{ file: string }>("imports", {
  namespace: "my-app",
  driver: { type: "sql", url: "sqlite://jobs.db" },
});
await imports.add("import", { file: "orders.csv" }, { jobId: "import-1" });

// Starts worker.ts, prints what it prints, and resolves once
// it prints a line starting with `line`.
async function start(name: string, line: string) {
  const child = Bun.spawn(["bun", "worker.ts"], { stdout: "pipe" });
  const decoder = new TextDecoder();
  let buffered = "";
  for await (const chunk of child.stdout) {
    buffered += decoder.decode(chunk, { stream: true });
    const lines = buffered.split("\n");
    buffered = lines.pop() ?? "";
    for (const text of lines) console.log(`${name}: ${text}`);
    if (lines.some((text) => text.startsWith(line))) break;
  }
  return child;
}

const first = await start("worker 1", "Started");
first.kill("SIGKILL"); // as an out-of-memory kill would
await first.exited;
console.log("worker 1 was killed mid-job");

const second = await start("worker 2", "Finished");
second.kill("SIGTERM");
await second.exited;

const job = await imports.getJob("import-1");
console.log(`import-1 is ${job?.state}`);
await imports.close();
