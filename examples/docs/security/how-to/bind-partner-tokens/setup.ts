import { testCa } from "@bunnery/common/mtls/testing";
import { issueClientSecret } from "@bunnery/security/partners";

// Two partners' clients. One holds a DPoP key, the other
// a client certificate. testCa() needs openssl.
const ca = testCa({ name: "Example partner CA" });
const reports = ca.client("example-reports");
const other = ca.client("someone-else");
await Bun.write("reports.pem", reports.cert);
await Bun.write("other.pem", other.cert);
ca.cleanup();

// The mobile client signs in with a secret you made.
const { secret, credential } = issueClientSecret();
await Bun.write(".env", `MOBILE_CLIENT_SECRET=${secret}\n`);

// What your API keeps: a hash and a thumbprint.
const saved = {
  mobileSecret: credential,
  reportsThumbprint: reports.thumbprint,
};
await Bun.write("clients.json", JSON.stringify(saved));
console.log("Certificates in reports.pem and other.pem");
