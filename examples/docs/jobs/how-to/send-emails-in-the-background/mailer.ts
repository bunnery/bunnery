// A pretend mail service, so this runs with no account.
// Swap sendMail for your provider's client.

export interface Email {
  to: string;
  subject: string;
}

/** The address can never receive mail: do not try again. */
export class BadAddressError extends Error {}

const busyOnce = new Set(["lin@example.com"]);

export async function sendMail(email: Email): Promise<void> {
  await Bun.sleep(50); // the network
  if (!email.to.includes("@")) {
    throw new BadAddressError(`${email.to} is not an address`);
  }
  if (busyOnce.delete(email.to)) {
    throw new Error("421 mail server busy, try later");
  }
}
