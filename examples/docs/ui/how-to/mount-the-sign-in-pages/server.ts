import { mountAuth } from "@bunnery/auth";
import { BunHttpAdapter } from "@bunnery/common";
import { authUi } from "@bunnery/ui/auth";
import { auth } from "./auth";

// Someone to sign in as.
await auth.api.signUpEmail({
  body: {
    name: "Ada",
    email: "ada@example.com",
    password: "correct-horse-battery",
  },
});

// The sign-in pages' configuration, served at /auth/config.json.
const signIn = authUi({
  auth,
  basePath: "/auth",
  afterSignIn: "/",
  afterSignOut: "/",
});

const app = new BunHttpAdapter();
app.use(signIn.basePath, signIn.router);
mountAuth(app, auth);
app.useStaticAssets(`${import.meta.dir}/public`, { prefix: "/public" });

// Your page, at every address it routes: the sign-in pages
// are drawn inside it under /account.
const page = Bun.file(`${import.meta.dir}/index.html`);
for (const path of ["/", "/account", "/account/*rest"]) {
  app.get(path, (_req, res) => {
    res.type("html").send(page);
  });
}

await app.listen(3000);
console.log("Open http://localhost:3000");
