import { run } from "graphile-worker";
import type { Task } from "graphile-worker";

interface Invoice {
  order: number;
}

const sendInvoice: Task = async (payload, helpers) => {
  const { order } = payload as Invoice;
  helpers.logger.info(`Invoiced order ${order}`);
};

// The app before the move: Graphile Worker on Postgres.
const runner = await run({
  connectionString: "postgres://user:password@127.0.0.1/shop",
  concurrency: 5,
  taskList: { send_invoice: sendInvoice },
  crontab: "0 2 * * * send_invoice",
});

// Added once: a second add with this key does nothing.
await runner.addJob(
  "send_invoice",
  { order: 1001 },
  { jobKey: "invoice-1001", jobKeyMode: "unsafe_dedupe" },
);

// Replaced by the next add with this key, and pushed back.
await runner.addJob(
  "send_invoice",
  { order: 1002 },
  {
    jobKey: "invoice-1002",
    runAt: new Date(Date.now() + 30_000),
    maxAttempts: 5,
  },
);
