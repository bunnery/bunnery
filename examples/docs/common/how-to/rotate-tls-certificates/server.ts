import type { LogEvent } from "@bunnery/common";
import { BunHttpAdapter } from "@bunnery/common";
import { certificateExpiry, mtls, rotateListener } from "@bunnery/common/mtls";
import { testCa } from "@bunnery/common/mtls/testing";

// Stand-ins for your real files: a server certificate with
// 20 days left, and two partners' client certificates.
const ca = testCa();
const current = ca.server({ days: 20 });
const billing = ca.client("billing-api");
const laptop = ca.client("old-laptop");

// mtls() warns when a certificate has under 30 days left.
const logger = (event: LogEvent) => {
  console.log(`${event.level}: ${event.message}`);
};

let serving = current.cert;
const app = new BunHttpAdapter(0, {
  // Lets a second listener share the port while the first
  // finishes. Linux only.
  server: {
    reusePort: true,
    tls: mtls({ ...current, clientCa: ca.cert, logger }),
  },
});

// For a monitor: how long the certificate in use has left.
app.get("/health", (_req, res) => {
  const [soonest] = certificateExpiry(serving);
  res.json({ daysLeft: soonest?.daysLeft });
});
app.get("/slow", async (_req, res) => {
  await Bun.sleep(300);
  res.send("finished");
});

await app.listen(0, "127.0.0.1");
const origin = `https://localhost:${app.listeningPort}`;

type Client = typeof billing;
async function call(path: string, { cert, key }: Client) {
  const tls = { ca: ca.cert, cert, key };
  try {
    const answer = await fetch(`${origin}${path}`, { tls });
    return `${answer.status} ${await answer.text()}`;
  } catch {
    return "refused at the handshake";
  }
}

console.log("before:", await call("/health", billing));
const inFlight = call("/slow", billing);

// A renewed certificate, and a list that revokes the laptop.
const renewed = ca.server({ days: 90 });
const crl = ca.revoke(laptop);
const next = { ...renewed, clientCa: ca.cert, crl, logger };
await rotateListener(app, mtls(next));
serving = renewed.cert;

console.log("in flight:", await inFlight);
console.log("after:", await call("/health", billing));
console.log("laptop:", await call("/health", laptop));

await app.close();
ca.cleanup();
