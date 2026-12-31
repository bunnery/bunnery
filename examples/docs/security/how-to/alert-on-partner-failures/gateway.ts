import { BunHttpAdapter } from "@bunnery/common";
import type { PartnerClient, PartnerEvent } from "@bunnery/security/partners";
import {
  issueClientSecret,
  partnerVerification,
} from "@bunnery/security/partners";
import {
  analyticsPartnerHook,
  createAnalyticsRecorder,
  createEventRing,
  createRedactor,
} from "@bunnery/security/analytics";
import { sqliteStore } from "@bunnery/security/store";
import { memoryReplayStore } from "@bunnery/signatures/server";

const login = issueClientSecret({ keyId: "login-1" });
await Bun.write("partner-secret.txt", login.secret);
const client: PartnerClient = {
  id: "example-orders",
  partner: "example-partner",
  active: true,
  revision: 1,
  clientAuth: { method: "client_secret", secrets: [login.credential] },
  requestSigning: { alg: "off" },
  tokenBinding: { mode: "none" },
  ipAllowlist: [],
};

// 1. Your log: one line for each refusal and new address.
function log(event: PartnerEvent) {
  if (event.type === "partner.request") return;
  const who = event.client ?? "(unknown client)";
  const what = event.code ?? "new address";
  console.log(`${event.type} ${who} ${what} ${event.address}`);
}

// 2. The counters the control plane's alerts read.
const service = "orders-api";
const recorder = createAnalyticsRecorder({ service });
const ring = createEventRing({ service, recorder });
const analytics = analyticsPartnerHook({
  recorder,
  ring,
  redactor: createRedactor(),
});

const origin = "http://localhost:3000";
const partners = partnerVerification({
  clients: (id) => (id === client.id ? client : undefined),
  token: () => undefined,
  publicOrigin: origin,
  tokenEndpoint: `${origin}/oauth/token`,
  proxies: ["127.0.0.1", "::1"],
  replay: memoryReplayStore(),
  record: (event) => {
    log(event);
    analytics(event);
  },
});

// Each second, the counts so far go to the control plane's
// store. Across machines, its agent sends them instead.
const store = sqliteStore({ path: "security.sqlite" });
await store.connect();
async function send() {
  const counters = recorder.flush({ all: true });
  const events = ring.take(500);
  if (counters.length === 0 && events.length === 0) return;
  const batch = crypto.randomUUID();
  await store.appendEvents?.(batch, events, counters);
}
setInterval(() => void send(), 1000);

const app = new BunHttpAdapter();
const endpoint = partners.tokenEndpoint((issued) => ({
  access_token: crypto.randomUUID(),
  token_type: issued.tokenType,
  expires_in: 600,
}));
app.post("/oauth/token", endpoint);
await app.listen(3000);
console.log("Listening on http://localhost:3000/");
