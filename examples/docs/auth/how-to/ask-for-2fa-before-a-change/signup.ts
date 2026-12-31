import { send } from "./browser";

const up = await send("POST", "/api/auth/sign-up/email", {
  name: "Ada",
  email: "ada@example.com",
  password: "correct horse battery staple",
});
console.log(`Ada signed up: ${up.status}`);
