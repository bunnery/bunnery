/** `@Encrypted()` on a controller: every route of it is encrypted. */
import type { MemoryStorageFile } from "@bunnery/nest";
import type { StoredDocument } from "./documents.dto";
import { FileInterceptor, UploadedFile, Validate } from "@bunnery/nest";
import { Encrypted } from "@bunnery/nest/encryption";
import { Body, Controller, Get, Post, UseInterceptors } from "@nestjs/common";
import { z } from "zod";
import { DocumentDto } from "./documents.dto";

@Controller("documents")
@Encrypted({ maxBytes: 64 * 1024 }) // over the module's own, for these routes
export class DocumentsController {
  /** The documents that were sent. */
  private readonly documents: StoredDocument[] = [];

  /** The interceptor sees an ordinary form, and its limits hold. */
  @Post()
  @UseInterceptors(FileInterceptor("scan", { limits: { fileSize: 16 * 1024 } }))
  @Validate({ responses: { 201: DocumentDto } })
  add(
    @UploadedFile() file: MemoryStorageFile,
    @Body("note") note: string,
  ): StoredDocument {
    const document = {
      name: file.originalFilename,
      type: file.mimetype,
      size: file.size,
      note,
    };
    this.documents.push(document);
    return document;
  }

  /** The documents. */
  @Get()
  @Validate({ responses: { 200: z.array(DocumentDto) } })
  list(): StoredDocument[] {
    return this.documents;
  }
}
