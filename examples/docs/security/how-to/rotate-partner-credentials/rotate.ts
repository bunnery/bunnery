import { BunHttpAdapter } from "@bunnery/common";
import type { PartnerClient } from "@bunnery/security/partners";
import {
  issueClientSecret,
  partnerVerification,
  rotateCredentials,
} from "@bunnery/security/partners";
import { memoryReplayStore } from "@bunnery/signatures/server";
import { z } from "zod";

const DAY = 86_400_000;
const origin = "http://localhost:3000";
const tokenUrl = `${origin}/oauth/token`;

// The partner's first secret, and its next one.
const first = issueClientSecret({ keyId: "secret-2026" });
const next = issueClientSecret({ keyId: "secret-2027" });

// The client as your database holds it.
let client: PartnerClient = {
  id: "example-orders",
  active: true,
  revision: 1,
  clientAuth: {
    method: "client_secret",
    secrets: [first.credential],
  },
  requestSigning: { alg: "off" },
  tokenBinding: { mode: "none" },
  ipAllowlist: [],
};

const partners = partnerVerification({
  clients: (id) => (id === client.id ? client : undefined),
  token: () => undefined,
  publicOrigin: origin,
  tokenEndpoint: tokenUrl,
  replay: memoryReplayStore(),
});
const app = new BunHttpAdapter();
const endpoint = partners.tokenEndpoint((issued) => ({
  access_token: crypto.randomUUID(),
  token_type: issued.tokenType,
  // Which secret it signed in with.
  key_id: issued.keyId,
}));
app.post("/oauth/token", endpoint);

// The partner signs in with one of its secrets.
const Answer = z.union([
  z.object({ key_id: z.string() }),
  z.object({ error: z.string() }),
]);
async function signIn(label: string, secret: string) {
  const body = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: client.id,
    client_secret: secret,
  });
  const init = { method: "POST", body };
  const response = await app.fetch(tokenUrl, init);
  const answer = Answer.parse(await response.json());
  const said = "key_id" in answer ? answer.key_id : answer.error;
  console.log(`  ${label}: ${response.status} ${said}`);
}

// One call rotates: add the new secret, and end the
// others `days` after `now`.
function rotate(days: 1 | 7 | 30, now = Date.now()) {
  const { clientAuth } = client;
  if (clientAuth.method !== "client_secret") return;
  const secrets = rotateCredentials(
    clientAuth.secrets,
    next.credential,
    days,
    now,
  );
  // A new revision: the change applies on the next call.
  client = {
    ...client,
    revision: Number(client.revision) + 1,
    clientAuth: { method: "client_secret", secrets },
  };
}

function list() {
  if (client.clientAuth.method !== "client_secret") return;
  for (const { keyId, notAfter } of client.clientAuth.secrets) {
    const days = notAfter === undefined ? 0 : notAfter - Date.now();
    const left = `ends in ${Math.round(days / DAY)} days`;
    const end = days === 0 ? "no end" : left;
    console.log(`  ${keyId}: ${end}`);
  }
}

console.log("Before:");
await signIn("first secret", first.secret);

const before = client;
console.log("Rotated today, a 7-day overlap:");
rotate(7);
list();
await signIn("first secret", first.secret);
await signIn("next secret", next.secret);

// The same rotation 8 days ago: its overlap is over.
console.log("Rotated 8 days ago, a 7-day overlap:");
client = { ...before, revision: 10 };
rotate(7, Date.now() - 8 * DAY);
await signIn("first secret", first.secret);
await signIn("next secret", next.secret);
