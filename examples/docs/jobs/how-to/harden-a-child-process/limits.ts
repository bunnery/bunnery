import { mkdir, readFile, writeFile } from "node:fs/promises";
import process from "node:process";
import { BunQueue, BunQueueWorker, MemoryDriver } from "@bunnery/jobs";

// The cgroup systemd-run made for this program, and its
// controllers, handed down to a `jobs` group below it.
const self = await readFile("/proc/self/cgroup", "utf8");
const scope = `/sys/fs/cgroup${self.trim().split("::")[1]}`;
const controllers = "+memory +pids +cpu";
await mkdir(`${scope}/self`);
await writeFile(`${scope}/self/cgroup.procs`, `${process.pid}`);
await writeFile(`${scope}/cgroup.subtree_control`, controllers);
await mkdir(`${scope}/jobs`);
await writeFile(`${scope}/jobs/cgroup.subtree_control`, controllers);

const driver = new MemoryDriver();
const options = { namespace: "my-app", driver };
const hungry = new URL("./hungry.ts", import.meta.url);

const imports = new BunQueue<{ mb: number }>("imports", options);
const worker = new BunQueueWorker<{ mb: number }, string>("imports", hungry, {
  ...options,
  target: {
    kind: "child-process",
    spawn: {
      // Each attempt in a cgroup of its own, with limits.
      cgroup: {
        parent: `${scope}/jobs`,
        limits: { memory: "128mb", pids: 64, cpus: 1 },
      },
    },
  },
});
let ended = 0;
const allEnded = Promise.withResolvers<void>();
const end = () => ++ended === 2 && allEnded.resolve();
worker.on("completed", (job, result) => {
  console.log(`${job.name}: ${result}`);
  end();
});
worker.on("dead", (job, error) => {
  console.log(`${job.name}: ${error.message}`);
  end();
});

await imports.add("small", { mb: 16 });
await imports.add("huge", { mb: 512 });
void worker.run();

await allEnded.promise;
await worker.close();
await imports.close();
await driver.close();
