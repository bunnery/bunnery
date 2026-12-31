import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { dialWebSocket } from "@bunnery/jobs/remote/serve";
import process from "node:process";

const executor = createRemoteExecutor({
  secret: Bun.env.GATEWAY_SECRET!,
  name: "reports-1",
  // Its own logs left out, so what it prints matches the page.
  onLog: () => {},
  handlers: {
    render: async () => {
      console.log("Rendering, for two seconds");
      await Bun.sleep(2000);
      console.log("Rendered");
      return { pages: 12 };
    },
  },
});

const dialer = dialWebSocket(executor, {
  url: "ws://localhost:3000/jobs-gateway/queues/reports",
});
process.on("SIGTERM", () => void dialer.stop());
