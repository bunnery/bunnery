// Probe 06: does fetch's `tls.ca` replace the system/Mozilla roots or add to them?
// Needs outbound HTTPS to a public site with a publicly trusted certificate.
import tls from "node:tls";

// Throwaway certificates live outside the repository, beside the checkout (see ../README.md §13).
const dir = process.env.MTLS_PROBE_CERTS ?? `${import.meta.dir}/../../../../../_scratch/bunnery/mtls-probes/certs`;
const ourCa = await Bun.file(`${dir}/ca.pem`).text();
const url = "https://example.com/";
console.log(`tls.rootCertificates: ${tls.rootCertificates.length} entries`);

async function attempt(name: string, init: RequestInit) {
  try {
    const r = await fetch(url, { ...init, keepalive: false, signal: AbortSignal.timeout(10_000) });
    console.log(`  ${name}: ${r.status}`);
    await r.arrayBuffer();
  } catch (e) {
    console.log(`  ${name}: threw ${(e as { code?: string }).code ?? ""} ${(e as Error).message.slice(0, 80)}`);
  }
}
await attempt("no tls option                     ", {});
await attempt("tls.ca = [our CA] only            ", { tls: { ca: [ourCa] } } as never);
await attempt("tls.ca = our CA string            ", { tls: { ca: ourCa } } as never);
await attempt("tls.ca = [...rootCertificates, CA]", { tls: { ca: [...tls.rootCertificates, ourCa] } } as never);
process.exit(0);
