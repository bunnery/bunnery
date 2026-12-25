import { mountAuth } from "@bunnery/auth";
import { BunHttpAdapter } from "@bunnery/common";
import { authUi, authUiLinks } from "@bunnery/ui/auth";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { organization } from "better-auth/plugins";

const ORIGIN = "http://localhost:3000";

// The pages' addresses, absolute, for the two links your app builds itself.
const links = authUiLinks({ basePath: "/auth", origin: ORIGIN });

// A stand-in for your mail service: it keeps the last link in a file.
async function mail(to: string, subject: string, link: string) {
  await Bun.write("last-link.txt", link);
  console.log(`To ${to}: ${subject}`);
}

const auth = betterAuth({
  baseURL: ORIGIN,
  // Make your own: openssl rand -base64 32
  secret: Bun.env.BETTER_AUTH_SECRET ?? "change-me-to-a-long-random-secret",
  database: memoryAdapter({
    user: [],
    session: [],
    account: [],
    verification: [],
    organization: [],
    member: [],
    invitation: [],
  }),
  // A failed link lands on the pages' error page, not better-auth's.
  onAPIError: { throw: true, errorURL: links.error },
  advanced: { ipAddress: { ipAddressHeaders: ["x-bun-auth-client-ip"] } },
  emailAndPassword: {
    enabled: true,
    // Send the url better-auth gives: the pages chose where it lands.
    sendResetPassword: ({ user, url }) =>
      mail(user.email, "Reset your password", url),
  },
  emailVerification: {
    sendOnSignUp: true,
    sendVerificationEmail: ({ user, url }) =>
      mail(user.email, "Confirm your e-mail address", url),
  },
  plugins: [
    organization({
      // The one link better-auth leaves to you: the pages' invitation page.
      sendInvitationEmail: ({ id, email, organization }) =>
        mail(email, `Join ${organization.name}`, links.invitation(id)),
    }),
  ],
});

const app = new BunHttpAdapter();
const ui = authUi({ auth, basePath: "/auth", afterSignIn: "/auth/account" });
app.use(ui.basePath, ui.router);
mountAuth(app, auth);

await app.listen(3000);
console.log(`Open ${ORIGIN}/auth/sign-up`);
