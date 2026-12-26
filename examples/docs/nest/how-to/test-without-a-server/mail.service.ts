import { Injectable } from "@nestjs/common";

@Injectable()
export class MailService {
  /** Would send an email; a test puts a fake in its place. */
  send(to: string, text: string): Promise<void> {
    const error = new Error(`No mail server for ${to}: ${text}`);
    return Promise.reject(error);
  }
}
