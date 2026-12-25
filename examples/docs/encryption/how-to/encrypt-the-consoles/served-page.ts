import { BunJobs, createJobsApi } from "@bunnery/jobs";
import { jobsUi } from "@bunnery/ui/jobs";

const jobs = new BunJobs({ namespace: "my-app" });
const api = createJobsApi({ jobs, basePath: "/admin/jobs-api" });

// The public half of the keys the API's decryptor holds.
const PUBLIC_KEY = Bun.env.ENCRYPTION_PUBLIC_KEY!;

export const ui = jobsUi({
  api,
  basePath: "/admin/jobs-console",
  encryption: { publicKeys: PUBLIC_KEY },
});
