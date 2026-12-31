import process from "node:process";
import type { RemoteJob } from "@bunnery/jobs/remote";
import { createFnHandler } from "./adapter";

const placeholder = "replace-me-with-32-random-characters";
const secret = process.env.BUN_JOBS_SECRET ?? placeholder;

type Greeting = RemoteJob<{ name: string }>;

// The function: the platform calls it with each event.
export const handler = createFnHandler({
  secret,
  handlers: {
    greet: (job: Greeting) => `Hello, ${job.data.name}`,
    // Answers its data unchanged, for the test kit.
    echo: (job) => job.data,
  },
});
