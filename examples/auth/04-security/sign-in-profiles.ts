/**
 * better-auth's sign-ins under @bunnery/security's login defences:
 * `authSignInProfiles(auth)` marks better-auth's sign-in routes with
 * @bunnery/security's `login` profile and reads the attempted account for
 * `identify`. Run through the adapter's `fetch()`, with no socket.
 *
 * ```bash
 * bun 04-security/sign-in-profiles.ts
 * ```
 *
 * - The order: `installSecurity` first, then `signIn.router` (marker routes
 *   that only call `next()`, left out of the app's OpenAPI document and
 *   typed client), then `mountAuth`.
 * - The policy's limit counts per address and attempted account on `login`
 *   routes: the third wrong password for one account is refused with a
 *   `429` before better-auth sees it, while another account from the same
 *   address still signs in.
 * - `identify` reads the body through `req.webRequest()`, so better-auth
 *   still reads it after.
 * - With @bunnery/security owning limits, better-auth's own limiter is off
 *   (`rateLimit: { enabled: false }`), so a sign-in is not counted twice.
 */
import type { BunRequest } from "@bunnery/common";
import type { SecurityPolicy } from "@bunnery/security";
import { mountAuth } from "@bunnery/auth";
import { authSignInProfiles } from "@bunnery/auth/security";
import { BunHttpAdapter, noopLogger } from "@bunnery/common";
import { generateOpenApi } from "@bunnery/common/lib/docs";
import { createSecurity } from "@bunnery/security";
import { installSecurity } from "@bunnery/security/http";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { jsonPost, PASSWORD, sharedOptions } from "../shared/auth";
import { checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("authSignInProfiles: better-auth's sign-ins under bun-security");

/** Two sign-ins a day per address and attempted account, on `login` routes. */
const POLICY: SecurityPolicy = {
  limits: [
    {
      id: "login-per-account",
      limit: 2,
      window: "1d",
      key: ["ip", "username"],
      profile: "login",
    },
  ],
};

/** An app with @bunnery/security, the markers (unless `markers: false`) and better-auth. */
async function host(markers = true) {
  const auth = betterAuth({
    ...sharedOptions(
      memoryAdapter({ user: [], session: [], account: [], verification: [] }),
    ),
    rateLimit: { enabled: false },
  });
  const signIn = authSignInProfiles(auth);
  const security = createSecurity<BunRequest>({
    policy: POLICY,
    secret: "a-secret-for-the-example-of-32-bytes-or-more",
    logger: noopLogger,
    identify: async (req) => await signIn.identify(req),
  });
  const app = new BunHttpAdapter(0, { logger: noopLogger });
  await installSecurity(app, security, { logger: noopLogger });
  if (markers) app.use(signIn.router);
  mountAuth(app, auth);
  for (const email of ["ann@example.test", "ben@example.test"]) {
    await app.fetch(
      "/api/auth/sign-up/email",
      jsonPost({ email, password: PASSWORD, name: email }),
    );
  }
  /** A sign-in from one address. */
  const attempt = async (email: string, password: string) =>
    (
      await app.fetch("/api/auth/sign-in/email", {
        ...jsonPost({ email, password }),
        remoteAddress: "203.0.113.7",
      })
    ).status;
  return { app, signIn, attempt };
}

/* ------------------------------------------------------------------ */
step("the marked routes");
const { app, signIn, attempt } = await host();
show("routes", [...signIn.routes]);
checkEqual(
  "better-auth's sign-in is a login route",
  signIn.routes.get("POST /api/auth/sign-in/email"),
  "login",
);
// Markers, not endpoints: the app's OpenAPI document (and a typed client
// generated from it) leaves them out, with no warning for them.
const { document, warnings } = generateOpenApi(app, {
  title: "API",
  version: "1",
});
checkEqual(
  "the markers are not in the app's OpenAPI document",
  [
    Object.keys(document.paths ?? {}).filter((path) =>
      signIn.routes.has(`POST ${path}`),
    ),
    warnings.filter((warning) => warning.message.includes("no responses")),
  ],
  [[], []],
);

/* ------------------------------------------------------------------ */
step("three wrong passwords for one account");
const statuses = [];
for (let i = 0; i < 3; i++) {
  statuses.push(await attempt("ann@example.test", "not the password"));
}
show("statuses", statuses);
checkEqual("the third is refused", statuses, [401, 401, 429]);
checkEqual(
  "another account from the same address still signs in",
  await attempt("ben@example.test", PASSWORD),
  200,
);

/* ------------------------------------------------------------------ */
step("negative control: without the markers");
// @bunnery/security sees better-auth's route, but not as a login route: the
// limit never applies, and every wrong password reaches better-auth.
const unmarked = await host(false);
const unmarkedStatuses = [];
for (let i = 0; i < 4; i++) {
  unmarkedStatuses.push(
    await unmarked.attempt("ann@example.test", "not the password"),
  );
}
show("statuses", unmarkedStatuses);
checkEqual("never refused", unmarkedStatuses, [401, 401, 401, 401]);

summary();
