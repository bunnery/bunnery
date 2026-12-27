import { Injectable } from "@nestjs/common";

@Injectable()
export class MailService {
  /** Sends one email. In a real app, this calls your mail provider. */
  send(to: string, text: string): Promise<void> {
    console.log(`To ${to}: ${text}`);
    return Promise.resolve();
  }
}
