import { issueClientSecret } from "@bunnery/security/partners";

// example-reports signs in with a client secret.
const reports = issueClientSecret({ keyId: "reports-1" });

// example-mobile signs in with its own key. In real life
// the partner makes it, and sends you the public half.
const { subtle } = crypto;
const ed25519 = { name: "Ed25519" };
const pair = await subtle.generateKey(ed25519, true, ["sign", "verify"]);
// Ed25519 makes a pair: this check tells TypeScript.
if (!("privateKey" in pair)) throw new TypeError("no pair");
const privateJwk = await subtle.exportKey("jwk", pair.privateKey);
const publicJwk = await subtle.exportKey("jwk", pair.publicKey);

// What the partners keep: the secret, and the private key.
const env = [
  `REPORTS_SECRET=${reports.secret}`,
  `MOBILE_KEY='${JSON.stringify(privateJwk)}'`,
];
await Bun.write(".env", `${env.join("\n")}\n`);
console.log("Saved the partners' secrets in .env");

// What you keep: the secret's hash, and the public key.
const clients = { reports: reports.credential, mobile: publicJwk };
await Bun.write("clients.json", JSON.stringify(clients));
console.log("Saved what you keep in clients.json");
