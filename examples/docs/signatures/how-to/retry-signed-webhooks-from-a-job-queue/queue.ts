import { BunQueue, BunQueueWorker, MemoryDriver } from "@bunnery/jobs";
import { signRequest } from "@bunnery/signatures";
import { Buffer } from "node:buffer";

const encoded = Bun.env.WEBHOOK_SECRET ?? "";
const secret = Buffer.from(encoded, "base64");

interface Webhook {
  url: string;
  event: { id: string; type: string };
}

// One store for the queue and its worker, in this program.
const driver = new MemoryDriver();
const settings = { namespace: "my-app", driver };
const name = "webhooks";
const webhooks = new BunQueue<Webhook>(name, settings);

// Each attempt builds and signs the request afresh.
async function deliver(webhook: Webhook, attempt: number) {
  const request = new Request(webhook.url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(webhook.event),
  });
  const signed = await signRequest(request, {
    alg: "hmac-sha256",
    key: secret,
    keyId: "my-app",
  });
  const response = await fetch(signed);
  console.log(`Attempt ${attempt}: ${response.status}`);
  if (!response.ok) {
    throw new Error(`answered ${response.status}`);
  }
}

const worker = new BunQueueWorker<Webhook>(
  name,
  (job) => deliver(job.data, job.attemptsMade),
  settings,
);
worker.on("completed", (job) => {
  console.log(`Delivered: ${job.data.event.id}`);
  void worker.close();
});

await webhooks.add(
  "order.created",
  {
    url: "http://localhost:4000/hooks",
    event: { id: "evt-1001", type: "order.created" },
  },
  { attempts: 5, backoff: { type: "fixed", delay: 200 } },
);
await worker.run();
await webhooks.close();
