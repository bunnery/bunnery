// Probe 07: does server.reload({ tls: { crl } }) start refusing a revoked client certificate?
// Throwaway certificates live outside the repository, beside the checkout (see ../README.md §13).
const dir = process.env.MTLS_PROBE_CERTS ?? `${import.meta.dir}/../../../../../_scratch/bunnery/mtls-probes/certs`;
const f = (n: string) => Bun.file(`${dir}/${n}`);
const ca = await f("ca.pem").text();
const crl = await f("ca.crl").text();
const base = { key: f("server.key"), cert: f("server.pem"), ca: f("ca.pem"), requestCert: true, rejectUnauthorized: true };
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, tls: base as never, fetch: () => new Response("v1") });
const hit = async (n: string) => {
  try { const r = await fetch(`https://localhost:${server.port}/`, { tls: { ca, cert: f(`${n}.pem`), key: f(`${n}.key`) } as never, keepalive: false }); return `${r.status} ${await r.text()}`; }
  catch (e) { return `threw ${(e as { code?: string }).code}`; }
};
console.log("before reload, revoked client:", await hit("client"));
server.reload({ tls: { ...base, crl }, fetch: () => new Response("v2") } as never);
console.log("after reload({ tls: { crl } }), revoked client:", await hit("client"));
console.log("after reload, unrevoked client2:", await hit("client2"));
server.stop(true);
process.exit(0);
