import { z } from "zod";

const site = "http://localhost:3000";
const Sessions = z.array(z.object({ userAgent: z.string().nullable() }));
const Session = z
  .object({ user: z.object({ company: z.string().nullish() }) })
  .nullable();

// Ada signs in on two devices.
async function signIn(device: string) {
  const answer = await fetch(`${site}/api/auth/sign-in/email`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: site,
      "user-agent": device,
    },
    body: JSON.stringify({
      email: "ada@example.com",
      password: "correct-horse-battery",
    }),
  });
  const cookie = answer.headers.getSetCookie()[0]?.split(";")[0] ?? "";
  return {
    cookie,
    origin: site,
    "user-agent": device,
    "content-type": "application/json",
  };
}
const laptop = await signIn(
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0",
);
const phone = await signIn(
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1",
);

// What /account/sessions lists.
const list = async () => {
  const answer = await fetch(`${site}/api/auth/list-sessions`, {
    headers: laptop,
  });
  return Sessions.parse(await answer.json());
};
console.log(`Devices signed in: ${(await list()).length}`);

// What /account saves.
await fetch(`${site}/api/auth/update-user`, {
  method: "POST",
  headers: laptop,
  body: JSON.stringify({ company: "Acme" }),
});
const session = async (headers: Record<string, string>) => {
  const answer = await fetch(`${site}/api/auth/get-session`, { headers });
  return Session.parse(await answer.json());
};
console.log(`Ada's company: ${(await session(laptop))?.user.company}`);

// "Sign out all other devices", from the laptop.
await fetch(`${site}/api/auth/revoke-other-sessions`, {
  method: "POST",
  headers: laptop,
  body: "{}",
});
console.log(`After signing out the others: ${(await list()).length}`);
console.log(`The phone is signed in: ${(await session(phone)) !== null}`);
