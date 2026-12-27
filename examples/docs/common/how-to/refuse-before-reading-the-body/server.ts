import { BunHttpAdapter, validate } from "@bunnery/common";
import { z } from "zod";

const banned = new Set(["203.0.113.9"]);
const MAX_BYTES = 1_000_000;

export const app = new BunHttpAdapter(0, {
  request: { parseBody: { maxContentLength: MAX_BYTES } },
});

// Runs before anything of the request is read.
app.addBeforeReadHook((request, server) => {
  const address = server.requestIP(request)?.address ?? "";
  if (banned.has(address)) {
    return new Response("Blocked\n", { status: 403 });
  }
  const size = request.headers.get("content-length");
  const length = Number(size);
  if (length > MAX_BYTES) {
    return new Response("Too large\n", { status: 413 });
  }
});

// Requests that pass are read, parsed and checked as usual.
const Note = z.object({ text: z.string().min(1).max(1000) });
app.post("/notes", validate({ body: Note }), (req, res) => {
  res.json({ saved: req.body });
});

if (import.meta.main) {
  await app.listen(3000);
  console.log(`Listening on ${app.url}`);
}
