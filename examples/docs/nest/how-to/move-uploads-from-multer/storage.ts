import type { UploadOptions } from "@bunnery/nest";
import { extname } from "node:path";

export const avatars: UploadOptions = {
  storageType: "disk",
  dest: "uploads/avatars",
  filename: (file) => `${file.fieldname}${extname(file.filename)}`,
};
