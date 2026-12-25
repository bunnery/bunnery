import { createClient } from "@bunnery/client";
import { withRoots } from "@bunnery/common/mtls";

interface Routes {
  "GET /health": { responses: { 200: { ok: boolean } } };
}

// Read at start-up, never kept in the repository.
const partnerCa = await Bun.file("partner-ca.pem").text();
const cert = await Bun.file("client.pem").text();
const key = await Bun.file("client-key.pem").text();

export const api = createClient<Routes>({
  baseUrl: "https://api.example.com",
  // The partner's authority, added to the public ones.
  tls: { ca: withRoots(partnerCa), cert, key },
  // A custom fetch hands the TLS options on to Bun's.
  fetch: (request, init) => fetch(request, init),
});
