import { emails } from "./jobs";

// What a sign-up or a "forgot password" page does:
// add the email and answer the visitor at once.
const retry = {
  attempts: 5,
  backoff: { type: "exponential", delay: 200 },
} as const;
await emails.add(
  "welcome",
  {
    to: "ada@example.com",
    subject: "Welcome",
  },
  retry,
);
await emails.add(
  "reset",
  {
    to: "lin@example.com",
    subject: "Reset your password",
  },
  retry,
);
await emails.add(
  "welcome",
  {
    to: "sam-at-example.com",
    subject: "Welcome",
  },
  retry,
);

console.log(`Queued ${await emails.count("waiting")} emails`);
await emails.close();
