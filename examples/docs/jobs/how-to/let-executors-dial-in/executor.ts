import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { dialWebSocket } from "@bunnery/jobs/remote/serve";
import process from "node:process";

const executor = createRemoteExecutor({
  secret: Bun.env.GATEWAY_SECRET!,
  name: "reports-1",
  handlers: {
    render: (job) => {
      console.log("Rendering the report for", JSON.stringify(job.data));
      return { pages: 12 };
    },
  },
});

// It dials out, so it needs no open port of its own.
const dialer = dialWebSocket(executor, {
  url: "ws://localhost:3000/jobs-gateway/queues/reports",
});
process.on("SIGTERM", () => void dialer.stop());
