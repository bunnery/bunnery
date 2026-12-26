import { jobs } from "./jobs";

// Each call below is refused when the code is checked.
// The comment above each one says an error is expected
// there, so the check passes only while it is refused.
export async function mistakes() {
  // @ts-expect-error: not a job the app has
  await jobs.now("sendWelcom", { to: "ada@example.com" });
  // @ts-expect-error: order is a number, not text
  await jobs.now("makeInvoice", { order: "1001" });
  // @ts-expect-error: the data is required
  await jobs.now("sendWelcome");
  // @ts-expect-error: a welcome must return a string
  jobs.define("sendWelcome", () => 42);
}
