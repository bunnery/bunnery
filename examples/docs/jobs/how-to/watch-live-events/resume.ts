import type { JobsLivePosition } from "@bunnery/jobs/api/contract";
import { connectJobsLive, jobsLiveChannels } from "@bunnery/jobs/api/contract";
import { writeFileSync } from "node:fs";

// Where the last run stopped, if it saved one.
const file = Bun.file("position.json");
const saved = (await file.exists())
  ? ((await file.json()) as JobsLivePosition)
  : undefined;

const live = connectJobsLive({
  url: "ws://localhost:3000/admin/jobs/ws",
  resumeFrom: saved,
  createSocket: (url, protocols) =>
    new WebSocket(url, {
      protocols,
      headers: { authorization: "Bearer let-me-in" },
    }),
});

let handled = 0;
live.subscribe([jobsLiveChannels.queue("emails")], {
  events: ["failed"],
  onEvent: (event) => {
    console.log(`A job failed: ${event.payload.error.message}`);
    // After handling it, never before: a restart then gets it again.
    writeFileSync("position.json", JSON.stringify(live.position()));
    if (++handled === 3) live.close();
  },
  onGap: (gap) => console.log(`Some events may be missing (${gap.reason})`),
});
