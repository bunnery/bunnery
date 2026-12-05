import {
  BunQueue, // holds the jobs
  BunQueueWorker, // runs them
  createDriver, // makes a store from settings
} from "@kingsleyweb/bun-jobs";

const driver = createDriver({
  type: "sql",
  url: "sqlite://jobs.db",
});

export const emails = new BunQueue("emails", {
  namespace: "my-app",
  driver,
});
export const worker = new BunQueueWorker("emails", send, {
  namespace: "my-app",
  driver,
});

function send() {
  return "sent";
}

export async function shutDown() {
  await worker.close();
  await emails.close();
  await driver.close(); // yours to close
}
