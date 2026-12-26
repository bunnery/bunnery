import { BunJobs } from "@bunnery/jobs";
import { localCompute } from "@bunnery/jobs/provider";

try {
  const jobs = new BunJobs({
    namespace: "my-app",
    driver: { type: "sql", url: "sqlite://jobs.db" },
    summon: {
      scripts: {
        // Starts each worker as a child process on this machine.
        summoner: localCompute({ entry: "./unit.ts" }),
        requireIsolation: "container",
      },
    },
  });
  await jobs.close();
} catch (error) {
  console.log((error as Error).message);
}
