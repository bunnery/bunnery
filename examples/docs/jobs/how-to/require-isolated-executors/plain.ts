import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { dialWebSocket } from "@bunnery/jobs/remote/serve";
import process from "node:process";

// Declares no isolation: it runs its jobs in its own process.
const executor = createRemoteExecutor({
  secret: Bun.env.GATEWAY_SECRET!,
  name: "plain-1",
  onLog: (level, message) => console.log(`${level}: ${message}`),
  handlers: { scan: () => ({ clean: true }) },
});

const dialer = dialWebSocket(executor, {
  url: "ws://localhost:3000/jobs-gateway/queues/uploads",
});
process.on("SIGTERM", () => void dialer.stop());
