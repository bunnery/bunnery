import { Injectable } from "@nestjs/common";

/** The address is gone: sending again cannot help. */
export class MailboxGoneError extends Error {
  override name = "MailboxGoneError";
}

/** A pretend mail server: busy twice, then it sends. */
@Injectable()
export class MailerService {
  private readonly tries = new Map<string, number>();

  send(to: string) {
    if (to.endsWith("@gone.example.com")) {
      throw new MailboxGoneError(`no mailbox for ${to}`);
    }
    const tries = (this.tries.get(to) ?? 0) + 1;
    this.tries.set(to, tries);
    if (tries < 3) throw new Error("mail server busy");
  }
}
