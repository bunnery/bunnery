import type {
  CustomStorageFile,
  MultiPartFileRecord,
  RouterErrorMiddlewareHandler,
  Storage,
} from "@bunnery/common";
import {
  BunHttpAdapter,
  handleMultipartFileFields,
  handleMultipartMultipleFiles,
  handleMultipartSingleFile,
  handleNoFiles,
  transformUploadOptions,
  uploadFieldsToMap,
  UploadError,
} from "@bunnery/common";

export const app = new BunHttpAdapter();

// multer({ dest: "uploads/", limits, fileFilter })
const avatars = transformUploadOptions({
  dest: "uploads/",
  limits: { fileSize: 64 * 1024 },
  // multer: cb(null, true), cb(null, false), cb(new Error()).
  // Here: true keeps, false skips, a string refuses.
  // validatedMimeType is read from the bytes, not the client.
  filter: (_req, file) =>
    file.validatedMimeType?.mime.startsWith("image/") || "Images only",
});

// multer({ storage: multer.memoryStorage() })
const memory = transformUploadOptions({ storageType: "memory" });

// upload.single("avatar"): req.file is `file`.
app.post("/profile", async (req, res) => {
  const upload = handleMultipartSingleFile;
  const { file } = await upload(req, "avatar", avatars);
  res.json({ saved: file?.path.startsWith("uploads/") });
});

// upload.array("photos", 3): req.files is `files`.
app.post("/photos", async (req, res) => {
  const upload = handleMultipartMultipleFiles;
  const { files } = await upload(req, "photos", 3, memory);
  res.json({ photos: files.map((f) => f.originalFilename) });
});

// upload.fields([...]): files by field name.
const listing = uploadFieldsToMap([
  { name: "cover", maxCount: 1 },
  { name: "gallery", maxCount: 4 },
]);
app.post("/listing", async (req, res) => {
  const upload = handleMultipartFileFields;
  const { files } = await upload(req, listing, memory);
  const count = (name: string) => files[name]?.length ?? 0;
  res.json({ cover: count("cover"), gallery: count("gallery") });
});

// upload.none(): text fields only, req.body as with multer.
app.post("/contact", async (req, res) => {
  const { body } = await handleNoFiles(req, memory);
  res.json(body);
});

// A storage engine of your own: handleFile and removeFile,
// as multer's _handleFile and _removeFile.
interface KeptFile extends CustomStorageFile {
  key: string;
}
export const kept = new Map<string, Uint8Array>();
const bucket: Storage<KeptFile> = {
  handleFile(record: MultiPartFileRecord) {
    const key = `docs/${crypto.randomUUID()}`;
    kept.set(key, record.file);
    return Promise.resolve({
      type: "custom",
      key,
      file: record.file,
      size: record.file.length,
      mimetype: record.mimeType,
      encoding: record.encoding,
      fieldname: record.fieldname,
      originalFilename: record.originalFilename,
      validatedMimeType: record.validatedMimeType,
    });
  },
  removeFile(file) {
    kept.delete(file.key);
  },
};
const documents = transformUploadOptions({
  storageType: "custom",
  storage: bucket,
});
app.post("/documents", async (req, res) => {
  const upload = handleMultipartMultipleFiles;
  const { files } = await upload(req, "docs", 2, documents);
  res.json({ stored: files.length, kept: kept.size });
});

// One error handler, as with multer's MulterError.
app.use(((error, _req, res, _next) => {
  // Anything else goes on to the next error handler.
  if (!(error instanceof UploadError)) throw error;
  const { code, field, message } = error;
  res.status(error.status).json({ code, field, message });
}) satisfies RouterErrorMiddlewareHandler);

if (import.meta.main) {
  await app.listen(3000);
  console.log(`Listening on ${app.url}`);
}
