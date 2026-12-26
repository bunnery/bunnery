import { extname } from "node:path";
import type { S3Client } from "bun";
import type {
  CustomStorageFile,
  MultiPartFileRecord,
  Storage,
} from "@bunnery/common";

/** A file once it is in the bucket. */
export interface S3File extends CustomStorageFile {
  /** The object's key in the bucket. */
  key: string;
}

/** Stores each uploaded file as an object in S3. */
export class S3Storage implements Storage<S3File> {
  constructor(
    /** The bucket the files go to. */
    readonly s3: S3Client,
    /** Put before every key, such as `"uploads/"`. */
    readonly prefix: string,
  ) {}

  async handleFile(record: MultiPartFileRecord) {
    const ext = extname(record.originalFilename);
    const key = `${this.prefix}${crypto.randomUUID()}${ext}`;
    const type = record.validatedMimeType?.mime ?? record.mimeType;
    await this.s3.write(key, record.file, { type });
    const file: S3File = {
      type: "custom",
      key,
      file: record.file,
      size: record.file.length,
      mimetype: record.mimeType,
      encoding: record.encoding,
      fieldname: record.fieldname,
      originalFilename: record.originalFilename,
      validatedMimeType: record.validatedMimeType,
    };
    return file;
  }

  async removeFile(file: S3File) {
    await this.s3.delete(file.key);
  }
}
