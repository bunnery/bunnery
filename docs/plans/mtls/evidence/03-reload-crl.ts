// Probe 03: certificate rotation and revocation on Bun.serve.
// (a) does server.reload({ tls }) swap the server certificate / the client CA?
// (b) is a `crl` TLS option accepted, and does it refuse a revoked client cert?
// Throwaway certificates live outside the repository, beside the checkout (see ../README.md §13).
const dir = process.env.MTLS_PROBE_CERTS ?? `${import.meta.dir}/../../../../../_scratch/bunnery/mtls-probes/certs`;
const f = (n: string) => Bun.file(`${dir}/${n}`);
const ca = await f("ca.pem").text();

async function attempt(port: number, name: string, clientTls: Record<string, unknown>) {
  try {
    const r = await fetch(`https://localhost:${port}/`, { tls: { ca, ...clientTls } as never, keepalive: false });
    console.log(`  ${name}: ${r.status} ${await r.text()}`);
  } catch (e) {
    console.log(`  ${name}: threw ${(e as { code?: string }).code ?? ""}`);
  }
}

// (a) reload: start trusting only ca2 (rogue's CA), then reload to trust ca.
{
  const server = Bun.serve({
    hostname: "127.0.0.1", port: 0,
    tls: { key: f("server.key"), cert: f("server.pem"), ca: f("ca2.pem"), requestCert: true, rejectUnauthorized: true },
    fetch: () => new Response("v1"),
  });
  console.log("== reload");
  await attempt(server.port, "before reload, client(ca) ", { cert: f("client.pem"), key: f("client.key") });
  await attempt(server.port, "before reload, rogue(ca2) ", { cert: f("rogue.pem"), key: f("rogue.key") });
  try {
    server.reload({
      tls: { key: f("server.key"), cert: f("server.pem"), ca: f("ca.pem"), requestCert: true, rejectUnauthorized: true },
      fetch: () => new Response("v2"),
    } as never);
    console.log("  reload({ tls }) did not throw");
  } catch (e) {
    console.log(`  reload({ tls }) threw: ${(e as Error).message}`);
  }
  await attempt(server.port, "after reload, client(ca)  ", { cert: f("client.pem"), key: f("client.key") });
  await attempt(server.port, "after reload, rogue(ca2)  ", { cert: f("rogue.pem"), key: f("rogue.key") });
  server.stop(true);
}

// (b) CRL: revoke client.pem in a CRL, pass `crl`.
{
  const crl = await Bun.file(`${dir}/ca.crl`).exists() ? await Bun.file(`${dir}/ca.crl`).text() : null;
  console.log(`== crl (crl file present: ${crl !== null})`);
  try {
    const server = Bun.serve({
      hostname: "127.0.0.1", port: 0,
      tls: { key: f("server.key"), cert: f("server.pem"), ca: f("ca.pem"), requestCert: true, rejectUnauthorized: true, crl } as never,
      fetch: () => new Response("crl-server"),
    });
    await attempt(server.port, "revoked client with crl option", { cert: f("client.pem"), key: f("client.key") });
    server.stop(true);
  } catch (e) {
    console.log(`  Bun.serve with crl threw: ${(e as Error).message}`);
  }
}
process.exit(0);
