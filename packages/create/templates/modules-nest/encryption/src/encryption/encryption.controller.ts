import type {
  BunRequest,
  BunResponse,
  RouterMiddlewareHandler,
} from "@bunnery/common";
import type { Decryptor } from "@bunnery/encryption/server";
import type { Message } from "./encryption.dto";
import { Controller, Get, HttpCode, Post, Req, Res } from "@nestjs/common";
import { memoryReplayStore, publicKeys } from "@bunnery/encryption/http";
import { Validate, ValidBody } from "@bunnery/nest";
import { Encrypted, InjectDecryptor } from "@bunnery/nest/encryption";
import { InvalidDto } from "../app.dto";
import { MessageDto, PublicKeysDto } from "./encryption.dto";

/** `GET /encryption-keys`, the public key, and `POST /secure/echo`, which takes encrypted requests only. */
@Controller()
export class EncryptionController {
  /** @bunnery/encryption's handler that answers the current public key. */
  private readonly publicKeys: RouterMiddlewareHandler;

  constructor(@InjectDecryptor() decryptor: Decryptor) {
    this.publicKeys = publicKeys(decryptor);
  }

  /** The public key a client encrypts with, asked again on each call so a rotation shows at once. */
  @Get("encryption-keys")
  @Validate({ responses: { 200: PublicKeysDto } })
  async keys(@Req() req: BunRequest, @Res() res: BunResponse): Promise<void> {
    await this.publicKeys(req, res, () => undefined);
  }

  /**
   * Answers the message it was sent. A plain request is refused with 415,
   * and a copy of one already received with 409; the body arrives opened,
   * and the answer is encrypted on the way out. The ids it remembers are
   * this process's: with several, give it a shared store
   * (`replayStore(cache)`).
   */
  @Post("secure/echo")
  @HttpCode(200)
  @Encrypted({ replay: { store: memoryReplayStore() } })
  @Validate({
    body: MessageDto,
    responses: { 200: MessageDto, 400: InvalidDto },
  })
  echo(@ValidBody() body: Message): Message {
    return { text: body.text };
  }
}
