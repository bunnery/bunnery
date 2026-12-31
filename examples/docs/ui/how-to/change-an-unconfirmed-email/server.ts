import { mountAuth } from "@bunnery/auth";
import { BunHttpAdapter } from "@bunnery/common";
import { authUi } from "@bunnery/ui/auth";
import { auth } from "./auth";

// Ada never confirmed her address; Grace did.
await auth.api.signUpEmail({
  body: {
    name: "Ada",
    email: "ada@example.com",
    password: "correct-horse-battery",
  },
});
const { user: grace } = await auth.api.signUpEmail({
  body: {
    name: "Grace",
    email: "grace@example.com",
    password: "correct-horse-battery",
  },
});
const context = await auth.$context;
await context.internalAdapter.updateUser(grace.id, { emailVerified: true });

const app = new BunHttpAdapter();
const ui = authUi({
  auth,
  basePath: "/auth",
  afterSignIn: "/auth/account/security",
});
app.use(ui.basePath, ui.router);
mountAuth(app, auth);

await app.listen(3000);
console.log("Open http://localhost:3000/auth/sign-in");
