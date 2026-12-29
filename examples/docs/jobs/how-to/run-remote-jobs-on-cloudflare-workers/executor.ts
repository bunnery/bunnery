import { createCloudflareHandler } from "@bunnery/jobs/adapters/cloudflare";
import type { RemoteJob } from "@bunnery/jobs/remote";

/** What the Worker's environment holds: its secret. */
interface Env {
  BUN_JOBS_SECRET: string;
}

type Greeting = RemoteJob<{ name: string }>;

// Cloudflare calls this Worker's fetch(request, env, ctx).
export default createCloudflareHandler<Env>({
  secret: (env) => env.BUN_JOBS_SECRET,
  handlers: {
    greet: (job: Greeting) => `Hello, ${job.data.name}`,
  },
});
