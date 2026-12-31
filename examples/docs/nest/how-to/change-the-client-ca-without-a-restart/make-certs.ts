// Throwaway certificates to try it with, made by openssl. Never use them live.
import { mkdirSync } from "node:fs";
import { testCa } from "@bunnery/common/mtls/testing";

const serverCa = testCa({ name: "Server CA" });
const clients2026 = testCa({ name: "Clients CA 2026" });
const clients2027 = testCa({ name: "Clients CA 2027" });
const serverIntermediate = serverCa.intermediate("Server Intermediate");
const server = serverIntermediate.server();
const billing = clients2026.client("billing-api");
const renewed = clients2027.client("billing-api");

mkdirSync("certs", { recursive: true });
await Bun.write("certs/server-ca.pem", serverCa.cert);
// The full chain: the server's own certificate, then its intermediate.
await Bun.write("certs/server.pem", server.cert + serverIntermediate.cert);
await Bun.write("certs/server-key.pem", server.key);
await Bun.write("certs/billing-2026.pem", billing.cert);
await Bun.write("certs/billing-2026-key.pem", billing.key);
await Bun.write("certs/billing-2027.pem", renewed.cert);
await Bun.write("certs/billing-2027-key.pem", renewed.key);
await Bun.write("certs/clients-ca-2027.pem", clients2027.cert);
// The client CA the app trusts now.
await Bun.write("certs/clients-ca.pem", clients2026.cert);

for (const ca of [serverCa, clients2026, clients2027]) ca.cleanup();
console.log("certificates written to certs/");
