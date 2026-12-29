import { generateKeyPairSync } from "node:crypto";
import { BunQueue, BunQueueWorker } from "@bunnery/jobs";
import type { AlertDelivery } from "@bunnery/security/control";
import {
  createSecurityApi,
  jobsDeliveryQueue,
  secureAdmin,
} from "@bunnery/security/control";
import { sqliteStore } from "@bunnery/security/store";

const newKey = () => generateKeyPairSync("ed25519").privateKey;

// The jobs live in a database, so a restart loses none.
const jobs = {
  namespace: "security",
  driver: { type: "sql", url: "sqlite://jobs.db" },
} as const;
const queue = new BunQueue<AlertDelivery>("alerts", jobs);

const api = createSecurityApi({
  store: sqliteStore({ path: "security.sqlite" }),
  // For this guide only, every caller is the admin Ada.
  authenticate: () => ({ id: "ada", name: "Ada" }),
  owners: ["ada"],
  allowWithoutStepUp: true,
  signing: { keyId: "bundles-1", privateKey: newKey() },
  audit: {
    signing: { keyId: "audit-1", privateKey: newKey() },
    allowNoExternalCheckpoints: true,
  },
  bans: { secret: "replace-me-with-32-random-characters" },
  basePath: "/security-api",
  // Each message to send is a job on the queue.
  alerts: {
    queue: () => jobsDeliveryQueue({ queue, now: Date.now }),
  },
});

// The worker sends each one; a failure is tried again.
const worker = new BunQueueWorker<AlertDelivery>(
  "alerts",
  (job) => api.alerts!.deliver(job.data),
  jobs,
);
void worker.run();

const admin = await secureAdmin({ port: 4000, api });
console.log(`Control plane on ${admin.url}`);
