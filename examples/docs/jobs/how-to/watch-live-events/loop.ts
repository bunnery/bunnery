import { connectJobsLive, jobsLiveChannels } from "@bunnery/jobs/api/contract";

const live = connectJobsLive({
  url: "ws://localhost:3000/admin/jobs/ws",
  reconnect: false,
  createSocket: (url, protocols) =>
    new WebSocket(url, {
      protocols,
      headers: { authorization: "Bearer let-me-in" },
    }),
});

let failures = 0;
for await (const item of live.events([jobsLiveChannels.queue("emails")], {
  events: ["failed"],
})) {
  if (item.kind === "gap") {
    console.log(`Some events may be missing (${item.gap.reason})`);
    continue;
  }
  console.log(`A job failed: ${item.event.payload.error.message}`);
  if (++failures === 2) break;
}
live.close();
console.log("Done");
