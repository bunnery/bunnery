/**
 * A remote executor over TCP on a machine whose clock runs ahead, run by
 * `remote-worker-tcp.ts` in a process of its own:
 *
 * ```bash
 * bun 09-integrations/helpers/clock-ahead-executor.ts <secret> <ms ahead>
 * ```
 *
 * It prints its port on the first line of its output, then serves until it
 * is stopped.
 */
import process from "node:process";
import { createRemoteExecutor } from "@bunnery/jobs/remote";
import { serveTcp } from "@bunnery/jobs/remote/serve";

const [secret = "", ahead = "0"] = process.argv.slice(2);
const real = Date.now.bind(Date);
// This process's clock, `ahead` ms fast: what a host without NTP drifts to.
Date.now = () => real() + Number(ahead);

const executor = createRemoteExecutor({
  secret,
  name: "thumbnails",
  handlers: { thumbnail: (job) => ({ size: (job.data as number) * 2 }) },
});
const server = serveTcp(executor, { port: 0, hostname: "127.0.0.1" });
console.log(server.port);
process.on("SIGTERM", () => {
  void server.stop().then(() => process.exit(0));
});
