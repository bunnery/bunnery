import process from "node:process";
import { S3Client } from "bun";
import {
  BunHttpAdapter,
  handleMultipartSingleFile,
  transformUploadOptions,
  UploadError,
} from "@bunnery/common";
import { S3Storage } from "./s3-storage";

const s3 = new S3Client({
  bucket: process.env.S3_BUCKET ?? "my-uploads",
  endpoint: process.env.S3_ENDPOINT,
  accessKeyId: process.env.S3_ACCESS_KEY_ID,
  secretAccessKey: process.env.S3_SECRET_ACCESS_KEY,
});

const uploads = transformUploadOptions({
  storageType: "custom",
  storage: new S3Storage(s3, "uploads/"),
  limits: { fileSize: 5 * 1024 * 1024 },
});

const app = new BunHttpAdapter();

app.post("/photos", async (req, res) => {
  try {
    const { file } = await handleMultipartSingleFile(req, "photo", uploads);
    res.status(201).json({ key: file?.key, size: file?.size });
  } catch (error) {
    if (!(error instanceof UploadError)) throw error;
    res.status(400).json({ code: error.code });
  }
});

await app.listen(3000);
console.log(`Listening on ${app.url}`);
