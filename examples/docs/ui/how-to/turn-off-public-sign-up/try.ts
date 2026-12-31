import { z } from "zod";

const base = "http://localhost:3000";
const json = { "content-type": "application/json", origin: base };

// What the pages are told to show.
const Config = z.object({
  pages: z.object({
    signUp: z.boolean().optional(),
    forgotPassword: z.boolean().optional(),
  }),
});
const config = await fetch(`${base}/auth/config.json`);
const { pages } = Config.parse(await config.json());
console.log(`Sign-up page: ${pages.signUp ?? true}`);
console.log(`Reset page: ${pages.forgotPassword ?? true}`);

// Anyone trying to sign up, with the page or without it.
const eve = {
  name: "Eve",
  email: "eve@example.com",
  password: "a-long-password",
};
const signUp = await fetch(`${base}/api/auth/sign-up/email`, {
  method: "POST",
  headers: json,
  body: JSON.stringify(eve),
});
console.log(`Eve signs up: ${signUp.status}`);

// You invite Ada, and she signs in.
const ada = {
  name: "Ada",
  email: "ada@example.com",
  password: "a-long-password",
};
const invite = await fetch(`${base}/admin/invite`, {
  method: "POST",
  headers: json,
  body: JSON.stringify(ada),
});
console.log(`Ada invited: ${invite.status}`);
const signIn = await fetch(`${base}/api/auth/sign-in/email`, {
  method: "POST",
  headers: json,
  body: JSON.stringify({ email: ada.email, password: ada.password }),
});
console.log(`Ada signs in: ${signIn.status}`);
