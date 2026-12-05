import type { BunRequest, StorageFile } from "@kingsleyweb/bun-common";
import { FileInterceptor, UploadedFile } from "@kingsleyweb/bun-nest";
import { Controller, Get, Post, Req, UseInterceptors } from "@nestjs/common";

@Controller("profile")
export class ProfileController {
  @Get()
  read(@Req() request: BunRequest) {
    return { name: request.cookies?.name ?? "stranger" };
  }

  @Post("photo")
  @UseInterceptors(FileInterceptor("photo"))
  photo(@UploadedFile() file?: StorageFile) {
    return { received: file?.originalFilename ?? null };
  }
}
