import { browser } from "./browser";

for (const name of ["Ada", "Xavier"]) {
  const send = browser();
  const up = await send("POST", "/api/auth/sign-up/email", {
    name,
    email: `${name.toLowerCase()}@example.com`,
    password: "correct horse battery staple",
  });
  console.log(`${name} signed up: ${up.status}`);
}
