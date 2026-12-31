import { Plugins, Queue, Scheduler, Worker } from "node-resque";

// The app before the move: node-resque on Redis.
const connection = { pkg: "ioredis", host: "127.0.0.1", port: 6379 };

const jobs = {
  sendInvoice: {
    plugins: [Plugins.Retry, Plugins.QueueLock],
    pluginOptions: {
      Retry: { retryLimit: 3, retryDelay: 1000 },
    },
    perform: async (order: number) => `Invoiced order ${order}`,
  },
};

const queue = new Queue({ connection }, jobs);
await queue.connect();
await queue.enqueue("invoices", "sendInvoice", [1001]);
await queue.enqueueIn(60_000, "invoices", "sendInvoice", [1002]);

// Moves delayed jobs to their queue when they are due.
const scheduler = new Scheduler({ connection });
await scheduler.connect();
await scheduler.start();

const worker = new Worker({ connection, queues: ["invoices"] }, jobs);
await worker.connect();
await worker.start();
worker.on("success", (_queue, _job, result) => console.log(result));
worker.on("failure", (_queue, _job, error) => console.log(error));
