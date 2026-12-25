/**
 * The OpenAPI document `bun run gen:client` turns into the sign-in pages'
 * route map (`app/auth/api/routes.gen.ts`): served by a better-auth on the
 * memory adapter with every plugin and option the pages support, so every
 * route they may call is in it. The pages call only what an app's
 * description lists; the map types the superset. A better-auth release that
 * changes a route or a body makes it stale, and `check:client` fails.
 */
import { passkey } from "@better-auth/passkey";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import {
  emailOTP,
  lastLoginMethod,
  magicLink,
  openAPI,
  organization,
  twoFactor,
  username,
} from "better-auth/plugins";

/** The document of every route the pages may call. */
export default async function routesOpenApi(): Promise<{
  /** The OpenAPI 3.1 document. */
  openapi: Record<string, unknown>;
}> {
  const send = async (): Promise<void> => {};
  const auth = betterAuth({
    // Neither reaches the routes: the document's paths are relative to the
    // base path, and the generator does not read its `servers`.
    baseURL: "http://localhost",
    secret: "routes-openapi-not-a-real-secret-0123456789",
    database: memoryAdapter({}),
    logger: { disabled: true },
    emailAndPassword: { enabled: true, sendResetPassword: send },
    emailVerification: { sendVerificationEmail: send },
    user: { changeEmail: { enabled: true } },
    socialProviders: {
      github: { clientId: "routes-openapi", clientSecret: "routes-openapi" },
    },
    plugins: [
      username(),
      twoFactor({ otpOptions: { sendOTP: send } }),
      magicLink({ sendMagicLink: send }),
      emailOTP({ sendVerificationOTP: send }),
      passkey(),
      organization({ sendInvitationEmail: send }),
      lastLoginMethod(),
      openAPI(),
    ],
  });
  return {
    openapi: (await auth.api.generateOpenAPISchema()) as unknown as Record<
      string,
      unknown
    >,
  };
}
