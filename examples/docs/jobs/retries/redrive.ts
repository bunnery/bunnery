import { BunQueue } from "@kingsleyweb/bun-jobs";

const payments = new BunQueue("payments", {
  namespace: "my-app",
  driver: { type: "sql", url: "sqlite://jobs.db" },
});

// Only the ones that died because the bank was down.
const reason = /bank not answering/;
await payments.retryAll("dead", { reason });
await payments.close();
