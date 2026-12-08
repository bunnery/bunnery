import type { BunRequest, StorageFile } from "@bunnery/nest";
import { FileInterceptor, UploadedFile } from "@bunnery/nest";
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
