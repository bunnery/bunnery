import { payments } from "./queue";

// Only the jobs that died because the bank was down.
const ids = await payments.retryAll("dead", {
  reason: /bank not answering/,
});
console.log(`Back in the queue: ${ids.join(", ")}`);
await payments.close();
