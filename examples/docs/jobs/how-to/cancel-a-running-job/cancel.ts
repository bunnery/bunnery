import { exports } from "./queue";

const job = await exports.getJob("export-7");
console.log(`Before: ${job?.state}`);

// Ends the job for good, whatever tries it has left.
const cancelled = await job?.fail("cancelled by an admin");
console.log(`Cancelled: ${cancelled}`);

const after = await exports.getJob("export-7");
console.log(`After: ${after?.state}`);
console.log(`Reason: ${after?.failedReason?.message}`);
await exports.close();
