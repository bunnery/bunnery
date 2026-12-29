import { BunJobs, createJobsApi } from "@bunnery/jobs";
import { z } from "zod";

const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "memory" },
  publishEvents: true,
});
const runner = jobs.runner<{ batches: number }, string>({
  id: "reindex",
  file: new URL("./task.ts", import.meta.url),
  args: { batches: 4 },
});
await runner.start();

const finished = Promise.withResolvers<string>();
runner.once("finished", (run) => finished.resolve(run.runId));
await runner.trigger();
const runId = await finished.promise;

// The management API serves the log; here it is asked with no server.
const api = createJobsApi({
  jobs,
  basePath: "/admin/jobs",
  authorize: () => true,
});
const Page = z.object({
  items: z.array(
    z.object({ seq: z.number(), stream: z.string(), message: z.string() }),
  ),
  lastSeq: z.number(),
});

// Three lines a page: each page starts after the last line read.
let since = 0;
for (let page = 1; ; page++) {
  const path = `/runners/reindex/runs/${runId}/logs?limit=3&since=${since}`;
  const { items, lastSeq } = Page.parse(
    await (await api.router.fetch(path)).json(),
  );
  if (items.length === 0) break;
  console.log(`page ${page}:`);
  for (const line of items)
    console.log(`  ${line.seq} ${line.stream}: ${line.message}`);
  since = items.at(-1)?.seq ?? lastSeq;
}
await runner.stop();
await jobs.close();
