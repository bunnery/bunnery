import { createSecurity } from "@bunnery/security";
import {
  analyticsHook,
  createAnalyticsRecorder,
  createEventRing,
  createRedactor,
} from "@bunnery/security/analytics";
import { withSecurity } from "@bunnery/security/serve";
import { sqliteStore } from "@bunnery/security/store";

// The control plane's store, where the shop's events go.
// Across machines, its agent sends them to the control
// plane instead.
const store = sqliteStore({ path: "security.sqlite" });
await store.connect();

const service = "shop";
const recorder = createAnalyticsRecorder({ service });
// Every request is kept here, so the preview sees them all.
// The default keeps every refusal and one allow in 1,000.
const ring = createEventRing({ service, recorder, sampleAllows: 1 });
const security = createSecurity({
  policy: { service },
  onDecision: analyticsHook({
    recorder,
    ring,
    redactor: createRedactor(),
  }),
});

// Each second, the events so far go to the store.
async function send() {
  const events = ring.take(500);
  if (events.length === 0) return;
  await store.appendEvents?.(crypto.randomUUID(), events);
}
setInterval(() => void send(), 1000);

const shop = () => new Response("Welcome to the shop\n");
const server = Bun.serve({
  port: 3000,
  fetch: withSecurity(security, shop, { trustProxy: "loopback" }),
});
console.log(`Listening on ${server.url}`);
