// Plays the proxy: forwards each client's certificate in Client-Cert.
import { X509Certificate } from "node:crypto";
import { z } from "zod";

const Answer = z.object({
  for: z.string().optional(),
  from: z.string().optional(),
  code: z.string().optional(),
});

/** Calls path as the holder of a certificate. */
async function call(method: string, path: string, name: string) {
  const pem = await Bun.file(`certs/${name}.pem`).text();
  const der = new X509Certificate(pem).raw.toString("base64");
  const answer = await fetch(`http://localhost:3000${path}`, {
    method,
    headers: { "client-cert": `:${der}:` },
  });
  const body = Answer.parse(await answer.json());
  console.log(
    `${name} ${method} ${path}: ${answer.status} ${body.code ?? body.for ?? body.from}`,
  );
}

await call("POST", "/orders", "billing");
await call("POST", "/orders", "reports");
await call("GET", "/reports", "reports");
await call("GET", "/reports", "staging");
await call("GET", "/invoices", "reports");
