import { Injectable } from "@nestjs/common";
import { Buffer } from "node:buffer";
import { createHmac, timingSafeEqual } from "node:crypto";

// The secret you share with the service that sends webhooks.
const secret = Bun.env.WEBHOOK_SECRET ?? "replace-me-with-a-random-secret";

@Injectable()
export class WebhooksService {
  // True when the signature was made from these exact bytes.
  verify(body: Buffer, signature: string): boolean {
    const hmac = createHmac("sha256", secret).update(body);
    const expected = Buffer.from(hmac.digest("hex"));
    const given = Buffer.from(signature);
    if (given.length !== expected.length) return false;
    return timingSafeEqual(given, expected);
  }
}
