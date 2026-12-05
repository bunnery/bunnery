import type { StorageFile } from "@kingsleyweb/bun-common";
import type { SavedAvatar } from "./avatars.interface";
import { FileInterceptor, UploadedFile } from "@kingsleyweb/bun-nest";
import {
  BadRequestException,
  Controller,
  Post,
  UseInterceptors,
} from "@nestjs/common";

const avatar = FileInterceptor("avatar", {
  storageType: "disk",
  dest: "./uploads",
  limits: { fileSize: 100_000 },
  filter: (req, file) => {
    const type = file.validatedMimeType?.mime ?? "";
    return type.startsWith("image/") || "Pictures only";
  },
});

@Controller("avatars")
export class AvatarsController {
  @Post()
  @UseInterceptors(avatar)
  save(@UploadedFile() file?: StorageFile): SavedAvatar {
    if (!file) throw new BadRequestException("Send a file");
    return {
      name: file.originalFilename,
      size: file.size,
      type: file.validatedMimeType?.mime,
    };
  }
}
