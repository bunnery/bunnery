import type { RouteManifest } from "@bunnery/client";
import { createClient } from "@bunnery/client";
import { app } from "./server";

// What each route answers. A generated client writes this.
interface Routes {
  "GET /invoices/:id": {
    params: { id: string };
    responses: { 200: Blob };
  };
  "GET /exports/photos": {
    responses: { 200: AsyncIterable<Uint8Array> };
  };
}
// The export arrives in pieces, as raw bytes.
const manifest = {
  "GET /exports/photos": { chunks: { 200: "raw" } },
} as const satisfies RouteManifest<Routes>;

const api = createClient<Routes>({
  baseUrl: "http://localhost",
  fetch: (request) => app.fetch(request),
  manifest,
});

// 1. A Blob, named from the answer's Content-Disposition.
const invoice = await api.get("/invoices/:id", {
  params: { id: "42" },
});
if (invoice.ok) {
  console.log("name:", invoice.filename);
  console.log("type:", invoice.data.type);
  console.log("size:", invoice.data.size, "bytes");
}

// 2. Piece by piece, never holding the whole file.
const photos = await api.get("/exports/photos");
if (photos.ok) {
  let bytes = 0;
  for await (const piece of photos.data) bytes += piece.length;
  console.log("export:", bytes, "bytes");
}

// 3. Straight to a file, as a stream: as: "stream".
const saved = await api.get("/invoices/:id", {
  params: { id: "43" },
  as: "stream",
});
if (saved.ok) {
  await Bun.write("invoice-43.pdf", new Response(saved.data));
  console.log("saved:", Bun.file("invoice-43.pdf").size, "bytes");
  await Bun.file("invoice-43.pdf").delete();
}
