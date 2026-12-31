import type { BunRouter } from "@bunnery/common";
import type { SecurityApi } from "@bunnery/security/control";
import type { OnApplicationShutdown, OnModuleInit } from "@nestjs/common";
import type { SignInRedirect } from "../admin/admin.interface";
import type { Auth } from "../auth/auth.interface";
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
import { Inject, Injectable } from "@nestjs/common";
import { HttpAdapterHost } from "@nestjs/core";
import { ADMIN_PATHS, AdminService } from "../admin/admin.service";
import { AppAuthService } from "../auth/auth.service";
import { env } from "../env";

/**
 * Serves the security console at `/admin/security` on `router`, over
 * @bunnery/security's control plane at `/admin/security-api`, and returns
 * the control plane, for closing. The signed-in better-auth user is the
 * operator. The users `SECURITY_OWNERS` names own the console: they hold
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
  router: BunRouter,
  auth: Auth,
  signIn: SignInRedirect,
): SecurityApi {
  const stepUp = stepUpHandler(auth, {
    clientIpHeader: DEFAULT_CLIENT_IP_HEADER,
  });
  router.use(stepUp.basePath, stepUp.router);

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
  router.use(api.basePath, api.router);

  const ui = securityUi({
    api,
    basePath: ADMIN_PATHS.security,
    stepUp: { endpoint: stepUp.basePath },
    // The page for any signed-in user; the API decides what they see in it.
    authorize: authorizeUi(auth, [{ allow: ["*"] }]),
    unauthorized: signIn,
    logger: createLogger({ level: env.LOG_LEVEL, name: "security-ui" }),
  });
  router.use(ui.basePath, ui.router);
  return api;
}

/** The security console, put on the app's router as it starts and closed as it stops. */
@Injectable()
export class SecurityConsoleService
  implements OnModuleInit, OnApplicationShutdown
{
  #api: SecurityApi | undefined;

  constructor(
    @Inject(AppAuthService) private readonly auth: AppAuthService,
    @Inject(AdminService) private readonly admin: AdminService,
    @Inject(HttpAdapterHost) private readonly host: HttpAdapterHost,
  ) {}

  /** Mounts the console and its control plane. */
  onModuleInit(): void {
    this.#api = installSecurityConsole(
      this.host.httpAdapter.getInstance<BunRouter>(),
      this.auth.auth,
      this.admin.signIn,
    );
  }

  /** Closes the control plane. */
  onApplicationShutdown(): void {
    this.#api?.close();
  }
}
