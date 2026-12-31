import {
  BunHttpAdapter,
  handleMultipartAnyFiles,
  transformUploadOptions,
  UploadError,
} from "@bunnery/common";

const KB = 1024;

const photos = transformUploadOptions({
  storageType: "disk",
  dest: "uploads",
  // At most three files, of 100 KB each.
  limits: { files: 3, fileSize: 100 * KB },
  // Judge each file by its bytes, not its name.
  filter: (_req, file) => {
    const real = file.validatedMimeType?.mime ?? "unknown";
    if (real === "image/png" || real === "image/jpeg") {
      return true;
    }
    const name = file.originalFilename;
    return `${name} is ${real}, not a photo`;
  },
});

const app = new BunHttpAdapter(0, {
  // The whole request, files and fields together.
  request: { parseBody: { maxContentLength: 400 * KB } },
});

app.post("/photos", async (req, res) => {
  try {
    const upload = handleMultipartAnyFiles;
    const { files } = await upload(req, photos);
    const names = files.map((f) => f.originalFilename);
    res.status(201).json({ saved: names });
  } catch (error) {
    if (!(error instanceof UploadError)) throw error;
    const { code, field, message } = error;
    res.status(error.status).json({ code, field, message });
  }
});

await app.listen(3000);
console.log(`Listening on ${app.url}`);
