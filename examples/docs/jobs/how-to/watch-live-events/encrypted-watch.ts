import { createEncryptor } from "@bunnery/encryption";
import { connectJobsLive, jobsLiveChannels } from "@bunnery/jobs/api/contract";

const live = connectJobsLive({
  url: "ws://localhost:4000/admin/jobs/ws",
  encryptor: createEncryptor({
    publicKeys: await Bun.file("public-key.txt").text(),
  }),
  reconnect: false,
  createSocket: (url, protocols) =>
    new WebSocket(url, {
      protocols,
      headers: { authorization: "Bearer let-me-in" },
    }),
});

live.subscribe([jobsLiveChannels.queue("emails")], {
  events: ["failed"],
  onEvent: (event) => {
    console.log(`Encrypted, a job failed: ${event.payload.error.message}`);
    live.close();
  },
});
