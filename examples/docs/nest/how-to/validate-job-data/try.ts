import { BunJobs } from "@bunnery/jobs";

const base = "http://localhost:3000/invoices";

/** Posts an invoice to the app, and prints the answer. */
async function post(invoice: { customer: string; cents?: number }) {
  const response = await fetch(base, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(invoice),
  });
  const body = await response.text();
  console.log(response.status, response.ok ? "added" : body);
}

await post({ customer: "ada", cents: 4200 });
await post({ customer: "", cents: -5 });

// Another program adds a job straight to the queue, with no schema.
const jobs = new BunJobs({
  namespace: "my-app",
  driver: { type: "file", root: "./jobs" },
});
await jobs.queue("invoices").add("send", { customer: "grace" });
await jobs.close();

await Bun.sleep(1000); // the app's worker runs both jobs
const counts = await fetch(`${base}/counts`);
console.log("counts", await counts.text());
