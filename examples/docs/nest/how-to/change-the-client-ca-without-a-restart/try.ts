import { z } from "zod";

const Hello = z.object({ checkedBy: z.string() });
const ca = await Bun.file("certs/server-ca.pem").text();

/** Calls the app as the holder of a certificate, or of none. */
async function call(label: string, name?: string) {
  const certificate =
    name === undefined
      ? {}
      : {
          cert: await Bun.file(`certs/${name}.pem`).text(),
          key: await Bun.file(`certs/${name}-key.pem`).text(),
        };
  try {
    const answer = await fetch("https://localhost:3000/hello", {
      keepalive: false,
      tls: { ca, ...certificate },
    });
    const hello = Hello.parse(await answer.json());
    console.log(
      `${label}: ${answer.status}, checked by the ${hello.checkedBy}`,
    );
  } catch {
    console.log(`${label}: refused at the handshake`);
  }
}

await call("2026 certificate", "billing-2026");
await call("2027 certificate", "billing-2027");
await call("no certificate");
