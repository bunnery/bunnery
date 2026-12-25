/** `@Encrypted()` on a provider that is no gateway: it would encrypt nothing, so the app refuses to start. */
import { Encrypted } from "@bunnery/nest/encryption";
import { Injectable } from "@nestjs/common";

@Injectable()
@Encrypted()
export class MisplacedService {
  /** Never reached: the app does not start. */
  send(): string {
    return "plain";
  }
}
