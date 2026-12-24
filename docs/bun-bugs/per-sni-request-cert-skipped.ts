// Bun.serve with per-serverName TLS entries: an entry with requestCert and
// rejectUnauthorized should refuse a client without a certificate. A client
// that sends no SNI (an IP address in the URL) gets the default context
// and reaches the server with no certificate, whenever the protected entry
// is not the first one (the first is the default). Exits 1 while that is so.
// Needs `openssl` on PATH, to make a throwaway CA and a server certificate.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "sni-mtls-"));
const run = (...args: string[]) => {
  const result = spawnSync("openssl", args, { cwd: dir });
  if (result.status !== 0) throw new Error(String(result.stderr));
};
const ec = ["-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes"];
run("req", "-x509", ...ec, "-keyout", "ca.key", "-out", "ca.pem", "-days", "2", "-subj", "/CN=Repro CA");
writeFileSync(join(dir, "server.ext"), "extendedKeyUsage=serverAuth\nsubjectAltName=DNS:protected.test,DNS:public.test,IP:127.0.0.1\n");
run("req", ...ec, "-keyout", "server.key", "-out", "server.csr", "-subj", "/CN=server");
run("x509", "-req", "-in", "server.csr", "-CA", "ca.pem", "-CAkey", "ca.key", "-CAcreateserial",
  "-out", "server.pem", "-days", "2", "-extfile", "server.ext");
const read = (file: string) => readFileSync(join(dir, file), "utf8");
const cert = read("server.pem");
const key = read("server.key");
const ca = read("ca.pem");

const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  tls: [
    { serverName: "public.test", cert, key },
    { serverName: "protected.test", cert, key, ca, requestCert: true, rejectUnauthorized: true },
  ],
  fetch: (req) => new Response(`reached, Host ${req.headers.get("host")}`),
});
const attempt = async (url: string, host?: string) => {
  try {
    const response = await fetch(url, {
      tls: { ca, ...(host === undefined ? {} : { serverName: host }) },
      headers: host === undefined ? { host: "protected.test" } : {},
      keepalive: false,
    });
    return `${response.status} ${await response.text()}`;
  } catch {
    return "refused";
  }
};
// control: with SNI protected.test and no certificate, the handshake is refused
const withSni = await attempt(`https://127.0.0.1:${server.port}/`, "protected.test");
// the case: no SNI (an IP address), Host header protected.test
const withoutSni = await attempt(`https://127.0.0.1:${server.port}/`);
server.stop(true);
rmSync(dir, { recursive: true, force: true });

console.log(Bun.version, { withSni, withoutSni });
if (withSni !== "refused") {
  console.log("inconclusive: the protected name did not refuse a client without a certificate");
  process.exit(2);
}
const ok = withoutSni === "refused";
console.log(ok ? "fixed: no SNI does not skip the client-certificate check" : "present: without SNI the request reaches the protected host with no certificate");
process.exit(ok ? 0 : 1);
