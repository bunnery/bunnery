import { z } from "zod";

const base = "http://localhost:3000";
const ada = {
  name: "Ada",
  email: "ada@example.com",
  password: "correct horse battery staple",
};

async function post(path: string, body: object) {
  return await fetch(`${base}/api/auth${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

function cookieOf(response: Response) {
  return response.headers
    .getSetCookie()
    .map((line) => line.split(";")[0])
    .join("; ");
}

const up = await post("/sign-up/email", ada);
const signedIn = cookieOf(up) === "" ? "no" : "yes";
console.log(`Sign up: ${up.status}, signed in: ${signedIn}`);

const early = await post("/sign-in/email", ada);
const Refused = z.object({ code: z.string() });
const { code } = Refused.parse(await early.json());
console.log(`Sign in first: ${early.status} ${code}`);

// Ada opens the link from her inbox.
const link = await Bun.file("mail.txt").text();
const opened = await fetch(link, { redirect: "manual" });
const cookie = cookieOf(opened);
const me = await fetch(`${base}/me`, { headers: { cookie } });
console.log(`Open the link, then /me: ${await me.text()}`);

const later = await post("/sign-in/email", ada);
console.log(`Sign in now: ${later.status}`);

const twice = await post("/sign-up/email", ada);
console.log(`Sign up again: ${twice.status}`);
