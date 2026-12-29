import { BunJobs } from "@bunnery/jobs";
import { z } from "zod";

// The jobs this service names when it is written.
interface Jobs {
  welcome: { data: { to: string }; result: string };
  invoice: { data: { id: number }; result: number };
}

const jobs = new BunJobs<Jobs>({
  namespace: "my-app",
  driver: { type: "memory" },
});
jobs.define("welcome", (job) => `hi ${job.data.to}`, {
  attempts: 3,
});
jobs.define("invoice", (job) => job.data.id);

// A name learned at run time, from a plugin or a file.
const Audit = z.object({ action: z.string() });
jobs.defineByName("audit", (job) => job.data.action, {
  attempts: 5,
  schema: { data: Audit },
});

for (const definition of jobs.definitions()) {
  const attempts = definition.options.attempts ?? 1;
  if ("visit" in definition) {
    // Defined by name: visit() hands it over with the
    // data and result types it was defined with.
    const kind = definition.visit((entry) =>
      entry.schema ? "by name, with a schema" : "by name",
    );
    console.log(`${definition.name}: ${kind}, attempts: ${attempts}`);
  } else {
    // From the job map: its name is one of the map's.
    console.log(`${definition.name}: declared, attempts: ${attempts}`);
  }
}
await jobs.close();
