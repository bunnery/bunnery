// Bun's WebSocket client given `tls.serverName`, to a wss: url whose IP the
// server's certificate covers while the name does not: the handshake should
// fail, as fetch's does with the same options. Bun 1.4.2 and 1.4.3 open the
// socket, checking the certificate against the URL's host and ignoring
// serverName. Exits 1 while that is so.
// Needs `openssl` on PATH, to make a throwaway CA and a server certificate.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "ws-server-name-"));
const run = (...args: string[]) => {
  const result = spawnSync("openssl", args, { cwd: dir });
  if (result.status !== 0) throw new Error(String(result.stderr));
};
const ec = ["-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes"];
run("req", "-x509", ...ec, "-keyout", "ca.key", "-out", "ca.pem", "-days", "2", "-subj", "/CN=Repro CA");
// The certificate covers 127.0.0.1 and media.test, never elsewhere.test.
writeFileSync(join(dir, "server.ext"), "extendedKeyUsage=serverAuth\nsubjectAltName=DNS:media.test,IP:127.0.0.1\n");
run("req", ...ec, "-keyout", "server.key", "-out", "server.csr", "-subj", "/CN=server");
run("x509", "-req", "-in", "server.csr", "-CA", "ca.pem", "-CAkey", "ca.key", "-CAcreateserial",
  "-out", "server.pem", "-days", "2", "-extfile", "server.ext");
const read = (file: string) => readFileSync(join(dir, file), "utf8");
const ca = read("ca.pem");

const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  tls: { cert: read("server.pem"), key: read("server.key") },
  fetch: (req, srv) => (srv.upgrade(req) ? undefined : new Response("plain")),
  websocket: { message() {} },
});
const url = `wss://127.0.0.1:${server.port}/`;
/** Opens a socket with these TLS options: "opened" or the error. */
const open = (tls: Record<string, unknown>) =>
  new Promise<string>((resolve) => {
    // Bun's client takes tls in a second argument object, beyond the DOM's constructor.
    const ws = new WebSocket(url, { tls } as unknown as string[]);
    ws.onopen = () => {
      resolve("opened");
      ws.close();
    };
    ws.onerror = (event) => resolve(`error: ${(event as ErrorEvent).message ?? "?"}`);
  });
// control: a name the certificate covers opens
const covered = await open({ ca, serverName: "media.test" });
// the case: a name it does not cover
const elsewhere = await open({ ca, serverName: "elsewhere.test" });
// fetch with the same options, for comparison: refused
const viaFetch = await fetch(`https://127.0.0.1:${server.port}/`, {
  tls: { ca, serverName: "elsewhere.test" },
}).then((r) => `status ${r.status}`, (e: unknown) => `error: ${String(e)}`);
server.stop(true);
rmSync(dir, { recursive: true, force: true });

console.log(Bun.version, Bun.revision, { covered, elsewhere, viaFetch });
if (covered !== "opened") {
  console.log("inconclusive: a name the certificate covers did not open");
  process.exit(2);
}
process.exit(elsewhere === "opened" ? 1 : 0);
