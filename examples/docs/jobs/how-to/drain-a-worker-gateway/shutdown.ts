import type { BunHttpAdapter } from "@bunnery/common";
import type { WorkerGateway } from "@bunnery/jobs/gateway";
import process from "node:process";

/** Drains the gateway, then stops the server, when the platform says so. */
export function closeOnSigterm(gateway: WorkerGateway, app: BunHttpAdapter) {
  async function shutdown() {
    await gateway.close();
    await app.close();
    process.exit(0);
  }
  process.on("SIGTERM", () => void shutdown());
}
