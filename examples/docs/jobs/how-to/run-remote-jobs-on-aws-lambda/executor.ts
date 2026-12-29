import process from "node:process";
import { createLambdaHandler } from "@bunnery/jobs/adapters/lambda";
import type { RemoteJob } from "@bunnery/jobs/remote";

const secret =
  process.env.BUN_JOBS_SECRET ?? "replace-me-with-32-random-characters";

type Greeting = RemoteJob<{ name: string }>;

// The function's handler: Lambda calls it with each event.
export const handler = createLambdaHandler({
  secret,
  handlers: {
    greet: (job: Greeting) => `Hello, ${job.data.name}`,
  },
});
