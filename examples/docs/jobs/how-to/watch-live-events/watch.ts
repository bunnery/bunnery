import { connectJobsLive, jobsLiveChannels } from "@bunnery/jobs/api/contract";

const live = connectJobsLive({
  url: "ws://localhost:3000/admin/jobs/ws",
  // A script ends at the first close rather than reconnecting.
  reconnect: false,
  // Bun's WebSocket can send headers, which authorize reads.
  createSocket: (url, protocols) =>
    new WebSocket(url, {
      protocols,
      headers: { authorization: "Bearer let-me-in" },
    }),
});

let state = "";
live.onChange((snapshot) => {
  if (snapshot.state === state) return;
  state = snapshot.state;
  console.log(`State: ${state}`);
});

live.subscribe([jobsLiveChannels.queue("emails")], {
  events: ["failed"],
  onEvent: (event) => {
    console.log(`A job failed: ${event.payload.error.message}`);
    live.close();
  },
});
