import { generateKeyPairSync } from "node:crypto";
import { DEFAULT_CLIENT_IP_HEADER, mountAuth } from "@bunnery/auth";
import {
  authOperator,
  sessionStepUp,
  stepUpHandler,
} from "@bunnery/auth/security";
import { BunHttpAdapter } from "@bunnery/common";
import { createSecurityApi } from "@bunnery/security/control";
import { memoryStore } from "@bunnery/security/store";
import { authUi } from "@bunnery/ui/auth";
import { securityStepUpUrl, securityUi } from "@bunnery/ui/security";
import { auth } from "./auth";

// Ada, the owner, to sign in as.
const { user } = await auth.api.signUpEmail({
  body: {
    name: "Ada",
    email: "ada@example.com",
    password: "correct-horse-battery",
  },
});

// The routes the step-up page calls: the password, then a code
// when two-factor sign-in is on. They make a fresh session.
const stepUp = stepUpHandler(auth, {
  clientIpHeader: DEFAULT_CLIENT_IP_HEADER,
});

// A new signing key. Keep real ones in your secret store.
const newKey = () => generateKeyPairSync("ed25519").privateKey;

const api = createSecurityApi({
  store: memoryStore(),
  basePath: "/admin/security-api",
  authenticate: authOperator(auth),
  owners: [user.id],
  // A risky change needs a session made in the last ten minutes;
  // an older one is sent to the dashboard's step-up page.
  stepUp: sessionStepUp(auth, {
    maxAge: Bun.env.STEP_UP_MAX_AGE ?? "10m",
    challenge: securityStepUpUrl("/admin/security"),
  }),
  signing: { keyId: "bundles-1", privateKey: newKey() },
  audit: {
    signing: { keyId: "audit-1", privateKey: newKey() },
    allowNoExternalCheckpoints: true,
  },
  bans: { secret: "replace-me-with-32-random-characters" },
});

const signIn = authUi({
  auth,
  basePath: "/auth",
  afterSignIn: "/admin/security",
});
const ui = securityUi({
  api,
  basePath: "/admin/security",
  // Serve the dashboard's own step-up page, over those routes.
  stepUp: { endpoint: stepUp.basePath },
  unauthorized: signIn.unauthorized,
});

const app = new BunHttpAdapter();
app.use(stepUp.basePath, stepUp.router);
app.use(api.basePath, api.router);
app.use(ui.basePath, ui.router);
app.use(signIn.basePath, signIn.router);
mountAuth(app, auth);

await app.listen(3000);
console.log(`Step-up page: ${ui.stepUpUrl}`);
console.log("Open http://localhost:3000/admin/security");
