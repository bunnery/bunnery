import type { BunHttpAdapter } from "@bunnery/common";
import type { SignInRedirect } from "./admin";
import type { Auth } from "./auth";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { DEFAULT_CLIENT_IP_HEADER } from "@bunnery/auth";
import { authorizeUi } from "@bunnery/auth/authorize/ui";
import {
  authOperator,
  authOperatorNames,
  sessionStepUp,
  stepUpHandler,
} from "@bunnery/auth/security";
import { createLogger } from "@bunnery/common";
import { createSecurityApi } from "@bunnery/security/control";
import { memoryStore } from "@bunnery/security/store";
import { securityStepUpUrl, securityUi } from "@bunnery/ui/security";
import { ADMIN_PATHS } from "./admin";
import { env } from "./env";
import { onClose } from "./lifecycle";

/**
 * Serves the security console at `/admin/security`, over @bunnery/security's
 * control plane at `/admin/security-api`. The signed-in better-auth user is
 * the operator. The users `SECURITY_OWNERS` names own the console: they hold
 * every permission, and can give other users a role in it; anyone else may
 * do nothing.
 *
 * A starter's control plane: its store is this process's memory, and its
 * signing keys are made at each start, so what is set up in it is gone on a
 * restart. For one that lasts, give it `sqliteStore()` (or Postgres) from
 * `@bunnery/security/store` and two Ed25519 keys from the environment
 * (`openssl genpkey -algorithm ed25519`).
 *
 * A change the console guards (publishing a policy, say) asks for a session
 * signed in within the last 10 minutes; the console opens its own page to
 * sign in again, over the routes `stepUpHandler()` serves.
 */
export function installSecurityConsole(
  app: BunHttpAdapter,
  auth: Auth,
  signIn: SignInRedirect,
): void {
  const stepUp = stepUpHandler(auth, {
    clientIpHeader: DEFAULT_CLIENT_IP_HEADER,
  });
  app.use(stepUp.basePath, stepUp.router);

  const owners = env.SECURITY_OWNERS ?? [];
  const api = createSecurityApi({
    store: memoryStore(),
    authenticate: authOperator(auth),
    operatorNames: authOperatorNames(auth),
    // The owners hold every permission and can give others a role in the
    // console. With SECURITY_OWNERS unset there is no owner, so nobody may
    // read or change anything until it is set.
    ...(owners.length > 0 ? { owners } : { authorize: () => false }),
    stepUp: sessionStepUp(auth, {
      maxAge: "10m",
      challenge: securityStepUpUrl(ADMIN_PATHS.security),
    }),
    signing: {
      keyId: "bundles",
      privateKey: generateKeyPairSync("ed25519").privateKey,
    },
    audit: {
      signing: {
        keyId: "audit",
        privateKey: generateKeyPairSync("ed25519").privateKey,
      },
      // The audit log's checkpoints stay in the store alone, as befits a store
      // that lives in memory; give it a sink once the store lasts.
      allowNoExternalCheckpoints: true,
    },
    bans: { secret: randomBytes(32) },
    basePath: ADMIN_PATHS.securityApi,
    logger: createLogger({ level: env.LOG_LEVEL, name: "security-api" }),
  });
  app.use(api.basePath, api.router);
  onClose(app, () => api.close());

  const ui = securityUi({
    api,
    basePath: ADMIN_PATHS.security,
    stepUp: { endpoint: stepUp.basePath },
    // The page for any signed-in user; the API decides what they see in it.
    authorize: authorizeUi(auth, [{ allow: ["*"] }]),
    unauthorized: signIn,
    logger: createLogger({ level: env.LOG_LEVEL, name: "security-ui" }),
  });
  app.use(ui.basePath, ui.router);
}
