import type { DiskStorageFile } from "@bunnery/nest";
import { FileInterceptor, UploadedFile } from "@bunnery/nest";
import { Controller, HttpCode, Post, UseInterceptors } from "@nestjs/common";
import { avatars } from "./storage";

@Controller()
export class UploadsController {
  @Post("avatar")
  @HttpCode(200)
  @UseInterceptors(FileInterceptor("avatar", avatars))
  avatar(@UploadedFile() file: DiskStorageFile) {
    return {
      name: file.originalFilename,
      savedAs: file.path,
      size: file.size,
    };
  }
}
