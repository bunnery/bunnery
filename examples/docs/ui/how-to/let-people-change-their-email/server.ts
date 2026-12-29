import { mountAuth } from "@bunnery/auth";
import { BunHttpAdapter } from "@bunnery/common";
import { authUi } from "@bunnery/ui/auth";
import { auth } from "./auth";
import { outbox } from "./mail";

// Ada, with her address already confirmed.
const { user } = await auth.api.signUpEmail({
  body: {
    name: "Ada",
    email: "ada@example.com",
    password: "correct-horse-battery",
  },
});
const context = await auth.$context;
await context.internalAdapter.updateUser(user.id, { emailVerified: true });

const app = new BunHttpAdapter();
const ui = authUi({
  auth,
  basePath: "/auth",
  afterSignIn: "/auth/account/security",
});
app.use(ui.basePath, ui.router);
mountAuth(app, auth);

// For this guide only: the stand-in mailer's messages, to follow their links.
app.get("/outbox", (_req, res) => {
  res.json(outbox);
});

await app.listen(3000);
console.log("Open http://localhost:3000/auth/sign-in");
