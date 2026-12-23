// Probe 01: what does Bun.serve do with requestCert/rejectUnauthorized/ca,
// and can a fetch handler see the client certificate?
// Run: bun 01-serve-mtls.ts   (certs made by ../README.md §13's openssl recipe)
// Throwaway certificates live outside the repository, beside the checkout (see ../README.md §13).
const dir = process.env.MTLS_PROBE_CERTS ?? `${import.meta.dir}/../../../../../_scratch/bunnery/mtls-probes/certs`;
const f = (n: string) => Bun.file(`${dir}/${n}`);
const ca = await f("ca.pem").text();

function protoKeys(o: object): string[] {
  const out = new Set<string>();
  let p: object | null = o;
  while (p && p !== Object.prototype) {
    for (const k of Object.getOwnPropertyNames(p)) out.add(k);
    p = Object.getPrototypeOf(p);
  }
  return [...out].sort();
}

async function run(label: string, tls: Record<string, unknown>) {
  let seen: Record<string, unknown> = {};
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    tls: { key: f("server.key"), cert: f("server.pem"), ...tls },
    fetch(req, srv) {
      const s = srv as unknown as Record<string, unknown>;
      seen = {
        requestIP: srv.requestIP(req),
        // any per-request TLS accessor?
        serverHasPeerCert: typeof s.getPeerCertificate,
        serverHasPeerCertificate: typeof s.peerCertificate,
        reqKeysWithTlsOrCert: protoKeys(req).filter((k) => /tls|cert|socket|peer|secure|auth/i.test(k)),
        headerCert: req.headers.get("x-client-cert"),
      };
      return new Response("ok");
    },
  });
  const url = `https://localhost:${server.port}/`;
  const tryFetch = async (name: string, clientTls: Record<string, unknown>) => {
    seen = {};
    try {
      const r = await fetch(url, { tls: { ca, ...clientTls } as never, keepalive: false });
      console.log(`  ${name}: status=${r.status} body=${await r.text()} handlerSaw=${JSON.stringify(seen)}`);
    } catch (e) {
      const err = e as Error & { code?: string };
      console.log(`  ${name}: fetch threw ${err.code ?? ""} ${err.message}`);
    }
  };
  console.log(`== ${label}`);
  await tryFetch("with trusted client cert", { cert: f("client.pem"), key: f("client.key") });
  await tryFetch("no client cert", {});
  await tryFetch("cert from untrusted CA", { cert: f("rogue.pem"), key: f("rogue.key") });
  await tryFetch("serverAuth-only cert (wrong EKU)", { cert: f("serverAsClient.pem"), key: f("serverAsClient.key") });
  server.stop(true);
}

{
  const probe = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("x") });
  console.log("Server methods:", protoKeys(probe).filter((k) => !k.startsWith("__")).join(","));
  probe.stop(true);
}
await run("A requestCert:true rejectUnauthorized:true ca:[ca]", { ca: f("ca.pem"), requestCert: true, rejectUnauthorized: true });
await run("B requestCert:true rejectUnauthorized:false ca:[ca]", { ca: f("ca.pem"), requestCert: true, rejectUnauthorized: false });
await run("C requestCert:true, no ca (Mozilla roots)", { requestCert: true, rejectUnauthorized: true });
await run("D ca only, requestCert unset", { ca: f("ca.pem") });
process.exit(0);
