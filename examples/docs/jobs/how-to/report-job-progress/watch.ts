import { videos } from "./queue";

// Any program that shares the store can read these.
const job = await videos.getJob("video-1");
console.log(`State: ${job?.state}`);
console.log(`Progress: ${JSON.stringify(job?.progress)}`);

const { logs } = await videos.getJobLogs("video-1");
console.log(`Log:\n${logs.join("\n")}`);
await videos.close();
