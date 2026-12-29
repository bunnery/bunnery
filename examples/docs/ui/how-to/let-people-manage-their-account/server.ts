import { mountAuth } from "@bunnery/auth";
import { BunHttpAdapter } from "@bunnery/common";
import { authUi } from "@bunnery/ui/auth";
import { auth } from "./auth";

// Someone to sign in as. Signing up signs Ada in here, on the
// server, so end that session: only real devices should show.
const { token } = await auth.api.signUpEmail({
  body: {
    name: "Ada",
    email: "ada@example.com",
    password: "correct-horse-battery",
  },
});
if (token !== null)
  await (await auth.$context).internalAdapter.deleteSession(token);

const app = new BunHttpAdapter();
const ui = authUi({ auth, basePath: "/auth", afterSignIn: "/auth/account" });
app.use(ui.basePath, ui.router);
mountAuth(app, auth);

await app.listen(3000);
console.log("Open http://localhost:3000/auth/sign-in");
