import { PgBoss } from "pg-boss";

interface Invoice {
  order: number;
}

// The app before the move: pg-boss on Postgres.
const boss = new PgBoss("postgres://user:password@127.0.0.1/shop");
boss.on("error", console.error);
await boss.start();

await boss.createQueue("invoices-failed");
await boss.createQueue("invoices", {
  retryLimit: 4,
  retryDelay: 1,
  retryBackoff: true,
  deadLetter: "invoices-failed",
});

await boss.send("invoices", { order: 1001 }, { singletonKey: "invoice-1001" });
await boss.sendThrottled(
  "invoices",
  { order: 1002 },
  null,
  3600,
  "reminder-1002",
);
await boss.schedule(
  "invoices",
  "0 2 * * *",
  { order: 0 },
  { tz: "Europe/London" },
);

await boss.work<Invoice>("invoices", async ([job]) => {
  console.log(`Invoiced order ${job?.data.order}`);
});
