const read = (name: string) => Bun.file(`certs/${name}`).text();
const ca = await read("ca.pem");
const cert = await read("billing-api.pem");
const key = await read("billing-api.key");
const url = "https://localhost:3000/hello";

// Trust the dev CA for these calls only, and show the
// client certificate.
const ok = await fetch(url, { tls: { ca, cert, key } });
console.log(ok.status, await ok.text());

interface Tls {
  ca?: string;
  cert?: string;
  key?: string;
}
async function attempt(label: string, tls: Tls) {
  try {
    const answer = await fetch(url, { tls });
    console.log(`${label}: ${answer.status}`);
  } catch {
    console.log(`${label}: refused`);
  }
}
await attempt("no client certificate", { ca });
await attempt("not trusting the CA", { cert, key });
