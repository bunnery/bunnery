// Bun.serve's server.reload({ tls }) should apply the new TLS settings, or
// throw. It keeps the old ones silently: a CRL passed to reload() does not
// refuse the certificate it revokes. Exits 1 while that is so.
// Needs `openssl` on PATH, to make a throwaway CA, certificates and a CRL.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "reload-tls-"));
const run = (...args: string[]) => {
  const result = spawnSync("openssl", args, { cwd: dir });
  if (result.status !== 0) throw new Error(String(result.stderr));
};
const ec = ["-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes"];
run("req", "-x509", ...ec, "-keyout", "ca.key", "-out", "ca.pem", "-days", "2", "-subj", "/CN=Repro CA",
  "-addext", "basicConstraints=critical,CA:TRUE", "-addext", "keyUsage=critical,keyCertSign,cRLSign");
for (const [name, usage] of [["server", "serverAuth"], ["client", "clientAuth"]]) {
  writeFileSync(join(dir, `${name}.ext`), `extendedKeyUsage=${usage}\nsubjectAltName=DNS:localhost,IP:127.0.0.1\n`);
  run("req", ...ec, "-keyout", `${name}.key`, "-out", `${name}.csr`, "-subj", `/CN=${name}`);
  run("x509", "-req", "-in", `${name}.csr`, "-CA", "ca.pem", "-CAkey", "ca.key", "-CAcreateserial",
    "-out", `${name}.pem`, "-days", "2", "-extfile", `${name}.ext`);
}
writeFileSync(join(dir, "index.txt"), "");
writeFileSync(join(dir, "crlnumber"), "01\n");
writeFileSync(join(dir, "ca.cnf"), "[ca]\ndefault_ca=d\n[d]\ndatabase=index.txt\ncrlnumber=crlnumber\ndefault_md=sha256\ndefault_crl_days=2\n");
run("ca", "-config", "ca.cnf", "-keyfile", "ca.key", "-cert", "ca.pem", "-revoke", "client.pem");
run("ca", "-config", "ca.cnf", "-keyfile", "ca.key", "-cert", "ca.pem", "-gencrl", "-out", "ca.crl");
const read = (file: string) => readFileSync(join(dir, file), "utf8");

const tls = { cert: read("server.pem"), key: read("server.key"), ca: read("ca.pem"), requestCert: true, rejectUnauthorized: true };
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, tls, fetch: () => new Response("ok") });
const hit = async () => {
  try {
    const response = await fetch(`https://localhost:${server.port}/`, {
      tls: { ca: read("ca.pem"), cert: read("client.pem"), key: read("client.key") },
      keepalive: false,
    });
    return String(response.status);
  } catch {
    return "refused";
  }
};
const before = await hit();
server.reload({ tls: { ...tls, crl: read("ca.crl") }, fetch: () => new Response("ok") } as Parameters<typeof server.reload>[0]);
const after = await hit();
server.stop(true);

// control: the same CRL given at start refuses the client
const fresh = Bun.serve({ hostname: "127.0.0.1", port: 0, tls: { ...tls, crl: read("ca.crl") } as typeof tls, fetch: () => new Response("ok") });
let control: string;
try {
  const response = await fetch(`https://localhost:${fresh.port}/`, {
    tls: { ca: read("ca.pem"), cert: read("client.pem"), key: read("client.key") },
    keepalive: false,
  });
  control = String(response.status);
} catch {
  control = "refused";
}
fresh.stop(true);
rmSync(dir, { recursive: true, force: true });

console.log(Bun.version, { before, afterReloadWithCrl: after, crlAtStart: control });
if (control !== "refused") {
  console.log("inconclusive: the CRL given at start did not refuse the client");
  process.exit(2);
}
const ok = after === "refused";
console.log(ok ? "fixed: reload() applied the CRL" : "present: reload() kept the old TLS settings");
process.exit(ok ? 0 : 1);
