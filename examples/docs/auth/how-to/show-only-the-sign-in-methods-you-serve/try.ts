import { z } from "zod";

const base = "http://localhost:3000";

// What a browser page would read.
const config = await fetch(`${base}/auth/config.json`);
const Config = z.object({
  signIn: z.object({
    email: z.boolean(),
    magicLink: z.boolean(),
    passkey: z.boolean(),
    social: z.array(
      z.object({ id: z.string(), name: z.string(), kind: z.string() }),
    ),
  }),
  password: z.object({ minLength: z.number() }),
});
const { signIn, password } = Config.parse(await config.json());
console.log(`config.json: ${config.status}`);
console.log(`  e-mail and password: ${signIn.email}`);
console.log(`  magic link: ${signIn.magicLink}`);
console.log(`  passkey: ${signIn.passkey}`);
console.log(`  social: ${JSON.stringify(signIn.social)}`);
console.log(`  shortest password: ${password.minLength}`);

// The page the server draws.
const page = await fetch(`${base}/sign-in`);
console.log(`/sign-in: ${page.status}`);
console.log(await page.text());
