// A stand-in mailer for this guide: it keeps each message in memory.
// Your app sends them with its own mailer instead.
export interface Mail {
  /** Who it goes to. */
  readonly to: string;
  /** What it asks. */
  readonly subject: string;
  /** The link in it. */
  readonly url: string;
}

export const outbox: Mail[] = [];

export function send(mail: Mail): Promise<void> {
  outbox.push(mail);
  console.log(`Mail to ${mail.to}: ${mail.subject}`);
  return Promise.resolve();
}
