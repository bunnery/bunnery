import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { dialWebSocket } from "@bunnery/jobs/remote/serve";
import process from "node:process";

const executor = createRemoteExecutor({
  secret: Bun.env.GATEWAY_SECRET!,
  name: "sandboxed-1",
  // What this host runs its jobs in. The gateway takes it on trust.
  isolation: { boundary: "container", perJob: true, egress: "none" },
  handlers: {
    scan: (job) => {
      console.log("Scanning", JSON.stringify(job.data));
      return { clean: true };
    },
  },
});

const dialer = dialWebSocket(executor, {
  url: "ws://localhost:3000/jobs-gateway/queues/uploads",
});
process.on("SIGTERM", () => void dialer.stop());
