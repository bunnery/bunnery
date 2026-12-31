import type { RouterErrorMiddlewareHandler } from "@bunnery/common";
import {
  BunHttpAdapter,
  handleMultipartSingleFile,
  transformUploadOptions,
  UploadError,
} from "@bunnery/common";
import { encryptedRoute } from "@bunnery/encryption/http";
import { createDecryptor } from "@bunnery/encryption/server";

const keys = Bun.env.ENCRYPTION_PRIVATE_KEYS!;
const decryptor = createDecryptor({ keys });

// The whole form, before it is encrypted: 1 MiB.
const maxBytes = 1_048_576;

// Each file is stored opened, in ./uploads, up to 100 kB.
const field = "scan";
const scans = transformUploadOptions({
  storageType: "disk",
  dest: "uploads",
  limits: { fileSize: 100_000 },
});

// deferBody: a request that is too large is refused
// by its Content-Length, before it is read.
const request = { deferBody: true };
const app = new BunHttpAdapter(0, { request });

app.use("/api", encryptedRoute(decryptor, { maxBytes }));

app.post("/api/documents", async (req, res) => {
  const upload = handleMultipartSingleFile(req, field, scans);
  const { file, body } = await upload;
  res.status(201).json({
    name: file?.originalFilename,
    type: file?.mimetype,
    size: file?.size,
    note: body.note,
  });
});

// A limit inside the form answers here, encrypted.
app.use(((error, _req, res, _next) => {
  if (!(error instanceof UploadError)) throw error;
  res.status(error.status).json({ error: error.message });
}) satisfies RouterErrorMiddlewareHandler);

await app.listen(3000);
console.log("Listening on http://localhost:3000");
