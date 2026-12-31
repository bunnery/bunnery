import { BunHttpAdapter, validate } from "@bunnery/common";
import { z } from "zod";

const parseBody = {
  // The cap is on the unpacked size, so a small packed body
  // that unpacks to gigabytes is refused with 413.
  maxContentLength: "100kb",
  // The codings you accept; any other is refused with 415.
  encodings: ["gzip", "br", "zstd"] as const,
};
export const app = new BunHttpAdapter(0, { request: { parseBody } });

const Readings = z.object({
  sensor: z.string(),
  values: z.array(z.number()).max(10_000),
});

app.post("/readings", validate({ body: Readings }), (req, res) => {
  const { sensor, values } = req.body;
  res.json({ sensor, count: values.length });
});

// A body refused while it is read never reaches a route:
// the adapter's error handler answers it.
function statusOf(error: unknown) {
  if (error instanceof Error && "status" in error) {
    if (typeof error.status === "number") return error.status;
  }
  return 500;
}
app.setErrorHandler((error, _req, res) => {
  const status = statusOf(error);
  const message = error instanceof Error ? error.message : "";
  const safe = status < 500 ? message : "Something went wrong";
  res.status(status).json({ error: safe });
});

if (import.meta.main) {
  await app.listen(3000);
  console.log(`Listening on ${app.url}`);
}
