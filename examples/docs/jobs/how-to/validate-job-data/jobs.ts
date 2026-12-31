import { BunJobs, JobDataValidationError } from "@bunnery/jobs";
import { z } from "zod";

const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "memory" },
});

// What a welcome email needs. The number may come as text.
const Welcome = z.object({
  to: z.email(),
  discount: z.coerce.number().int().min(0).max(50),
});

const sent = Promise.withResolvers<void>();
jobs.define(
  "sendWelcome",
  async (job) => {
    // job.data is the schema's output: discount is a number.
    const price = 100 - job.data.discount;
    console.log(`Welcome ${job.data.to}: first month ${price}`);
    sent.resolve();
  },
  { schema: { data: Welcome } },
);

// A good job, with the number as a form sends it.
await jobs.now("sendWelcome", { to: "ada@example.com", discount: "10" });

// A bad one is refused before anything is stored.
try {
  await jobs.now("sendWelcome", { to: "not an address", discount: 90 });
} catch (error) {
  if (!(error instanceof JobDataValidationError)) throw error;
  for (const issue of error.issues) {
    console.log(`Refused: ${issue.path} ${issue.message}`);
  }
}

await jobs.start();
await sent.promise;
await jobs.close();
