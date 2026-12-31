import { z } from "zod";

const site = "http://localhost:3000";
const Config = z.object({
  description: z.object({ account: z.object({ changeEmail: z.boolean() }) }),
});
const Outbox = z.array(
  z.object({ to: z.string(), subject: z.string(), url: z.string() }),
);
const Session = z.object({ user: z.object({ email: z.string() }) }).nullable();

const config = Config.parse(
  await (await fetch(`${site}/auth/config.json`)).json(),
);
console.log(
  `The account page offers the change: ${config.description.account.changeEmail}`,
);

// Ada signs in and asks for a new address, as the account page does.
const signedIn = await fetch(`${site}/api/auth/sign-in/email`, {
  method: "POST",
  headers: { "content-type": "application/json", origin: site },
  body: JSON.stringify({
    email: "ada@example.com",
    password: "correct-horse-battery",
  }),
});
const cookie = signedIn.headers.getSetCookie()[0]?.split(";")[0] ?? "";
const headers = { cookie, origin: site, "content-type": "application/json" };
const asked = await fetch(`${site}/api/auth/change-email`, {
  method: "POST",
  headers,
  body: JSON.stringify({
    newEmail: "ada@lovelace.example",
    callbackURL: "/auth/account",
  }),
});
console.log(`Asked for ada@lovelace.example: ${asked.status}`);

// Each message's link, followed as Ada would click it.
const email = async () => {
  const answer = await fetch(`${site}/api/auth/get-session`, { headers });
  return Session.parse(await answer.json())?.user.email;
};
let read = 0;
for (let step = 0; step < 2; step += 1) {
  const mail = Outbox.parse(await (await fetch(`${site}/outbox`)).json()).slice(
    read,
  );
  read += mail.length;
  for (const { to, subject, url } of mail) {
    await fetch(url, { headers, redirect: "manual" });
    console.log(`${to}: "${subject}", clicked. Address now: ${await email()}`);
  }
}
