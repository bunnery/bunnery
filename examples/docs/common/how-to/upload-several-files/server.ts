import type { BunResponse, StorageFile } from "@bunnery/common";
import {
  BunHttpAdapter,
  handleMultipartFileFields,
  handleMultipartMultipleFiles,
  transformUploadOptions,
  uploadFieldsToMap,
  UploadError,
} from "@bunnery/common";

// Kept in memory here; use storageType "disk" to save.
const storageType = "memory";
const memory = transformUploadOptions({ storageType });
// A listing: one cover, and up to three photos.
const listing = uploadFieldsToMap([
  { name: "cover" },
  { name: "photos", maxCount: 3 },
]);

const names = (files: StorageFile[]) =>
  files.map((file) => file.originalFilename);

function refuse(res: BunResponse, error: UploadError) {
  const { code, field } = error;
  res.status(error.status).json({ code, field });
}

const app = new BunHttpAdapter();

// Up to three files on one field, `photos`.
app.post("/gallery", async (req, res) => {
  try {
    const upload = handleMultipartMultipleFiles;
    const result = await upload(req, "photos", 3, memory);
    const { body, files } = result;
    res.json({ album: body.album, photos: names(files) });
  } catch (error) {
    if (!(error instanceof UploadError)) throw error;
    refuse(res, error);
  }
});

// Files on several named fields.
app.post("/listing", async (req, res) => {
  try {
    const { body, files } = await handleMultipartFileFields(
      req,
      listing,
      memory,
    );
    res.json({
      title: body.title,
      cover: names(files.cover ?? []),
      photos: names(files.photos ?? []),
    });
  } catch (error) {
    if (!(error instanceof UploadError)) throw error;
    refuse(res, error);
  }
});

await app.listen(3000);
console.log(`Listening on ${app.url}`);
