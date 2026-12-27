import { mountAuth } from "@bunnery/auth";
import { BunHttpAdapter } from "@bunnery/common";
import { authUi, authUiLinks } from "@bunnery/ui/auth";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { magicLink } from "better-auth/plugins";

// Stands in for your e-mail service while you try it:
// prints the link, and keeps the last one in mail.txt.
async function sendMail(to: string, link: string) {
  console.log(`Link for ${to} written to mail.txt`);
  await Bun.write("mail.txt", link);
}

const links = authUiLinks({ basePath: "/auth" });

const auth = betterAuth({
  baseURL: "http://localhost:3000",
  // Make your own: openssl rand -base64 32
  secret: Bun.env.BETTER_AUTH_SECRET ?? "change-me-to-a-long-random-secret",
  database: memoryAdapter({
    user: [],
    session: [],
    account: [],
    verification: [],
  }),
  plugins: [
    magicLink({
      expiresIn: 600, // seconds: the link works for 10 minutes
      sendMagicLink: ({ email, url }) => sendMail(email, url),
    }),
  ],
  // An expired or used link lands on the pages' error page.
  onAPIError: { throw: true, errorURL: links.error },
  advanced: { ipAddress: { ipAddressHeaders: ["x-bun-auth-client-ip"] } },
});

const app = new BunHttpAdapter();
const ui = authUi({ auth, basePath: "/auth", afterSignIn: "/" });
app.use(ui.basePath, ui.router);
mountAuth(app, auth);

app.get("/", async (req, res) => {
  const session = await auth.api.getSession({
    headers: req.request.headers,
  });
  if (session === null) {
    res.redirect(ui.links.signIn("/"));
    return;
  }
  res.send(`Hello, ${session.user.email}`);
});

await app.listen(3000);
console.log("Open http://localhost:3000/");
