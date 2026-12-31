import type { MemoryStorageFile } from "@bunnery/nest";
import type { DocumentFormDto, StoredDocumentDto } from "./documents.dto";
import {
  FileInterceptor,
  UploadedFile,
  ValidBody,
  Validate,
} from "@bunnery/nest";
import { Encrypted } from "@bunnery/nest/encryption";
import { Controller, Post, UseInterceptors } from "@nestjs/common";
import { documentForm } from "./documents.dto";

@Controller("documents")
// On the controller, it covers every route; maxBytes counts the whole form.
@Encrypted({ maxBytes: 64 * 1024 })
export class DocumentsController {
  @Post()
  // Written above the interceptor, so it checks the fields the form held.
  @Validate({ body: documentForm })
  // The interceptor sees an ordinary form, and its own limits hold.
  @UseInterceptors(FileInterceptor("scan", { limits: { fileSize: 16 * 1024 } }))
  add(
    @UploadedFile() file: MemoryStorageFile,
    @ValidBody() form: DocumentFormDto,
  ): StoredDocumentDto {
    return {
      name: file.originalFilename,
      type: file.mimetype,
      size: file.size,
      note: form.note,
    };
  }
}
