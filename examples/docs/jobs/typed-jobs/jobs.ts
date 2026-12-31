import { BunJobs } from "@bunnery/jobs";

// Every job the app has, its data and what it returns.
export interface Jobs {
  sendWelcome: { data: { to: string }; result: string };
  makeInvoice: { data: { order: number }; result: { pdf: string } };
  cleanUp: { data: void };
}

export const jobs = new BunJobs<Jobs>({
  namespace: "my-app",
  driver: { type: "memory" },
});

// job.data is { to: string }; the handler must return a string.
jobs.define("sendWelcome", (job) => `sent to ${job.data.to}`);

jobs.define("makeInvoice", (job) => ({
  pdf: `invoice-${job.data.order}.pdf`,
}));

jobs.define("cleanUp", () => undefined);
