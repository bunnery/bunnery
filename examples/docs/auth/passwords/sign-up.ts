import { auth } from "./auth";

const { user } = await auth.api.signUpEmail({
  body: {
    name: "Ada",
    email: "ada@example.com",
    password: "correct horse battery staple",
  },
});
console.log(`Signed up: ${user.email}`);
