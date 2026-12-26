import { connectJobsLive } from "@bunnery/jobs/api/contract";

// No header this time: the server refuses the upgrade.
const live = connectJobsLive({
  url: "ws://localhost:3000/admin/jobs/ws",
  maxRefusedRetries: 0,
});

live.onChange(({ state, reason, detail }) => {
  if (state !== "refused") return;
  console.log(`Reason: ${reason}`);
  console.log(detail);
});
