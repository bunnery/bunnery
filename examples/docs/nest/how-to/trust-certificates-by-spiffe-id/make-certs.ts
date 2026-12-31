// Throwaway certificates to try it with, made by openssl. Never use them live.
import { mkdirSync } from "node:fs";
import { testCa } from "@bunnery/common/mtls/testing";

const ca = testCa({ name: "Partners CA" });
const clients = {
  billing: ca.client("billing-api", {
    uris: ["spiffe://example.test/ns/prod/sa/billing-api"],
  }),
  reports: ca.client("reports-api", {
    uris: ["spiffe://example.test/ns/prod/sa/reports-api"],
  }),
  staging: ca.client("reports-api", {
    uris: ["spiffe://example.test/ns/staging/sa/reports-api"],
  }),
};

mkdirSync("certs", { recursive: true });
await Bun.write("certs/partners-ca.pem", ca.cert);
for (const [name, client] of Object.entries(clients)) {
  await Bun.write(`certs/${name}.pem`, client.cert);
}
// The registry of certificates allowed to read invoices: none yet.
await Bun.write("partners.json", JSON.stringify({ invoices: [] }));
ca.cleanup();
console.log("certificates written to certs/");
