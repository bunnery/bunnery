import { z } from "zod";

const site = "http://localhost:3000";
const Config = z.object({
  description: z.object({ account: z.object({ changeEmail: z.boolean() }) }),
});
const Session = z.object({ user: z.object({ email: z.string() }) }).nullable();
const Problem = z.object({ message: z.string() });

const config = Config.parse(
  await (await fetch(`${site}/auth/config.json`)).json(),
);
console.log(
  `The account page offers the change: ${config.description.account.changeEmail}`,
);

// Each person signs in and asks for a new address, as the account page does.
async function change(email: string, newEmail: string) {
  const signedIn = await fetch(`${site}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: site },
    body: JSON.stringify({ email, password: "correct-horse-battery" }),
  });
  const cookie = signedIn.headers.getSetCookie()[0]?.split(";")[0] ?? "";
  const headers = { cookie, origin: site, "content-type": "application/json" };
  const answer = await fetch(`${site}/api/auth/change-email`, {
    method: "POST",
    headers,
    body: JSON.stringify({ newEmail }),
  });
  const session = await fetch(`${site}/api/auth/get-session`, { headers });
  const now = Session.parse(await session.json())?.user.email;
  const why = answer.ok
    ? ""
    : ` (${Problem.parse(await answer.json()).message})`;
  console.log(`${email} -> ${newEmail}: ${answer.status}${why}, now ${now}`);
}

await change("ada@example.com", "ada@lovelace.example");
await change("grace@example.com", "grace@hopper.example");
