import { encodeJobId } from "@bunnery/jobs/api/contract";
import { jobEventsLink, jobLink, runLogLink, workerLink } from "./links";

const id = "INV-2026/0042";
console.log(jobLink("invoices", id));
console.log(workerLink("invoices", "invoice-renderer"));
console.log(runLogLink("nightly-report", "run-3"));
console.log(jobEventsLink("invoices", id));

// The job page reads the job from the API by the same id.
const api = "http://localhost:3000/admin/jobs-api";
const job = await fetch(`${api}/queues/invoices/jobs/${encodeJobId(id)}`);
console.log(`The API finds the job: ${job.status}`);
// Without encoding, the slash splits the path in two.
const raw = await fetch(`${api}/queues/invoices/jobs/${id}`);
console.log(`Unencoded: ${raw.status}`);
