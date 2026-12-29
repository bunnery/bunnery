import process from "node:process";
import { createAzureHandler } from "@bunnery/jobs/adapters/azure";
import type { RemoteJob } from "@bunnery/jobs/remote";

const secret =
  process.env.BUN_JOBS_SECRET ?? "replace-me-with-32-random-characters";

type Greeting = RemoteJob<{ name: string }>;

// The HTTP trigger's handler, for app.http() to register.
export const handler = createAzureHandler({
  secret,
  // Streams progress: the app enables HTTP streams.
  streaming: true,
  handlers: {
    greet: async (job: Greeting) => {
      await job.updateProgress(50);
      return `Hello, ${job.data.name}`;
    },
  },
});
