/**
 * A worker in a process of its own that runs one `echo` job over HTTP/3,
 * with no `tls` on its target: the executor's certificate is trusted
 * through `NODE_EXTRA_CA_CERTS`, which only a fresh process reads. Prints
 * the job's state and return value as one JSON line.
 *
 * Usage: bun http3-worker.ts <url> <secret>
 */
import { BunJobs, MemoryDriver } from "../../../lib/index";

const [url, secret] = process.argv.slice(2);
if (url === undefined || secret === undefined) {
  throw new TypeError("usage: http3-worker.ts <url> <secret>");
}
const jobs = new BunJobs({
  namespace: `http3-worker-${process.pid}`,
  driver: new MemoryDriver(),
});
const worker = jobs.remoteWorker(
  "media",
  {
    url,
    secret,
    httpVersion: "3",
    binding: "http",
    transportRetry: { attempts: 2, maxDelay: 20 },
  },
  { pollInterval: 5, maxBlock: 10, lockDuration: 5_000 },
);
void worker.run();
const added = await jobs.queue("media").add("echo", 3);
const deadline = Date.now() + 6_000;
let state: string | undefined;
let returnValue: unknown;
while (Date.now() < deadline) {
  const job = await jobs.queue("media").getJob(added.id);
  state = job?.state;
  returnValue = job?.returnValue;
  if (state === "completed" || state === "failed") {
    break;
  }
  await Bun.sleep(20);
}
console.log(JSON.stringify({ state, returnValue }));
await worker.close({ force: true });
await jobs.close({ timeout: 100 });
process.exit(0);
