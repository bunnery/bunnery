import { invoices } from "./queue";

for (const order of [1001, 1002]) {
  await invoices.add("send", { order }, { jobId: `invoice-${order}` });
}
console.log(`Waiting: ${await invoices.count("waiting")}`);
await invoices.close();
