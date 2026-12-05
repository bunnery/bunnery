import { auth } from "./auth";

const { user } = await auth.api.signInEmail({
  body: {
    email: "ada@example.com",
    password: "correct horse battery staple",
  },
});
console.log(`Signed in: ${user.email}`);
