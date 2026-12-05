import {
  BunHttpAdapter,
  handleMultipartSingleFile,
  transformUploadOptions,
  UploadError,
} from "@kingsleyweb/bun-common";

const photos = transformUploadOptions({
  storageType: "disk",
  dest: "uploads",
  limits: { fileSize: 1024 * 1024 },
  filter: (req, file) =>
    file.validatedMimeType?.mime.startsWith("image/") ||
    "Only images are accepted",
});

const app = new BunHttpAdapter();

app.post("/photos", async (req, res) => {
  try {
    const { body, file } = await handleMultipartSingleFile(
      req,
      "photo",
      photos,
    );
    res.status(201).json({
      caption: body.caption,
      name: file?.originalFilename,
      type: file?.validatedMimeType?.mime,
      size: file?.size,
    });
  } catch (error) {
    if (!(error instanceof UploadError)) throw error;
    res.status(error.status).json({
      code: error.code,
      message: error.message,
    });
  }
});

await app.listen(3000);
console.log(`Listening on ${app.url}`);
