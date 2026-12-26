const base = "http://localhost:3000";

// What a browser page would read.
const config = await fetch(`${base}/auth/config.json`);
const { signIn, password } = (await config.json()) as {
  signIn: {
    email: boolean;
    magicLink: boolean;
    passkey: boolean;
    social: { id: string; name: string }[];
  };
  password: { minLength: number };
};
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
