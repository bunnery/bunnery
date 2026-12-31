import { defineHandler, jobsFromContext } from "@bunnery/jobs";

interface Args {
  customers: string[];
}

// Runs in its own process. It decides what needs doing and
// adds one job per customer; the workers do the work.
export default defineHandler<Args, number>(async (ctx) => {
  const jobs = jobsFromContext(ctx);
  try {
    const invoices = jobs.queue<{ to: string }>("invoices");
    const day = new Date(ctx.startedAt).toISOString();
    const added = await invoices.addBulk(
      ctx.args.customers.map((to) => ({
        name: "send-invoice",
        data: { to },
        // One job per customer per night, however often
        // this script runs that night.
        opts: { jobId: `${day.slice(0, 10)}:${to}`, attempts: 3 },
      })),
    );
    return added.filter((job) => job.wasAdded).length;
  } finally {
    await jobs.close();
  }
});
