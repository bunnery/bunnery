import { BunHttpAdapter } from "@bunnery/common";
import {
  partnerRegistry,
  partnerVerification,
} from "@bunnery/security/partners";
import { memoryReplayStore } from "@bunnery/signatures/server";
import { openStore } from "./store";

const store = openStore();
await store.connect();
const registry = partnerRegistry({ store });

const origin = "http://localhost:3000";
const partners = partnerVerification({
  // Each call reads its client from the registry, which
  // keeps it until the store says it changed.
  clients: registry.clients,
  // This page only gets tokens, so none is ever checked.
  token: () => undefined,
  publicOrigin: origin,
  tokenEndpoint: `${origin}/oauth/token`,
  replay: memoryReplayStore(),
});

const app = new BunHttpAdapter();
const endpoint = partners.tokenEndpoint((issued) => ({
  access_token: crypto.randomUUID(),
  token_type: issued.tokenType,
  expires_in: 600,
}));
app.post("/oauth/token", endpoint);

await app.listen(3000);
console.log("Listening on http://localhost:3000/");
