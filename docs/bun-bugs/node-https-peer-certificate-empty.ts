// node:https's getPeerCertificate() should return the verified client
// certificate's contents (its raw DER). Exits 1 while it does not.
// Needs `openssl` on PATH, to make a throwaway CA and two certificates.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import https from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "peer-cert-"));
const run = (...args: string[]) => {
  const result = spawnSync("openssl", args, { cwd: dir });
  if (result.status !== 0) throw new Error(String(result.stderr));
};
run("req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes",
  "-keyout", "ca.key", "-out", "ca.pem", "-days", "2", "-subj", "/CN=Repro CA");
for (const [name, usage] of [["server", "serverAuth"], ["client", "clientAuth"]]) {
  writeFileSync(join(dir, `${name}.ext`),
    `extendedKeyUsage=${usage}\nsubjectAltName=DNS:localhost,IP:127.0.0.1\n`);
  run("req", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes",
    "-keyout", `${name}.key`, "-out", `${name}.csr`, "-subj", `/CN=${name}`);
  run("x509", "-req", "-in", `${name}.csr`, "-CA", "ca.pem", "-CAkey", "ca.key",
    "-CAcreateserial", "-out", `${name}.pem`, "-days", "2", "-extfile", `${name}.ext`);
}
const read = (file: string) => readFileSync(join(dir, file), "utf8");

const server = https.createServer(
  { cert: read("server.pem"), key: read("server.key"), ca: read("ca.pem"), requestCert: true, rejectUnauthorized: true },
  (req, res) => {
    // Partial: on the affected releases the socket lacks the method.
    const socket = req.socket as Partial<import("node:tls").TLSSocket>;
    const method = typeof socket.getPeerCertificate === "function";
    const peer = method ? socket.getPeerCertificate?.(true) : undefined;
    res.end(JSON.stringify({ authorized: socket.authorized, method, subject: peer?.subject?.CN, hasRaw: peer?.raw !== undefined }));
  },
);
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address() as import("node:net").AddressInfo;
const response = await fetch(`https://127.0.0.1:${port}/`, {
  tls: { ca: read("ca.pem"), cert: read("client.pem"), key: read("client.key") },
});
const seen = (await response.json()) as { authorized: boolean; method: boolean; subject?: string; hasRaw: boolean };
server.close();
rmSync(dir, { recursive: true, force: true });

console.log(Bun.version, seen);
const ok = seen.authorized && seen.subject === "client" && seen.hasRaw;
console.log(ok ? "fixed: the peer certificate is reported" : "present: authorized, but no certificate contents");
process.exit(ok ? 0 : 1);
