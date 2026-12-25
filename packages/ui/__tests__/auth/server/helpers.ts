/**
 * Shared helpers for the sign-in pages' server tests: the pages over the
 * docs viewer's tiny fixture bundle (nothing here depends on what `app/auth`
 * renders), and a real better-auth instance on the memory adapter.
 */
import type { BetterAuthOptions } from "better-auth";
import type { AuthUiInternals } from "../../../lib/auth/authUi";
import type { AuthUi, AuthUiOptions } from "../../../lib/auth/types";
import { BunRouter, noopLogger } from "@bunnery/common";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { createAuthUi } from "../../../lib/auth/authUi";
import { FIXTURE_ENTRY, NO_DIST } from "../../docs/server/helpers";

export { cspNonce, parseCsp } from "../../docs/server/helpers";

/** A better-auth instance on the memory adapter, with the recommended settings. */
export function makeAuth(overrides: Partial<BetterAuthOptions> = {}) {
  return betterAuth({
    baseURL: "http://localhost",
    secret: "test-secret-not-a-real-secret-0123456789",
    database: memoryAdapter({
      user: [],
      session: [],
      account: [],
      verification: [],
    }),
    logger: { disabled: true },
    rateLimit: { enabled: false },
    onAPIError: { throw: true, errorURL: "/auth/error" },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      sendResetPassword: async () => {},
    },
    emailVerification: { sendVerificationEmail: async () => {} },
    ...overrides,
  });
}

/** The pages over the fixture bundle, built in memory, with a silent logger. */
export function fixtureAuthUi(
  options: Partial<AuthUiOptions> = {},
  internals: AuthUiInternals = {},
): AuthUi {
  return createAuthUi(
    { auth: makeAuth(), logger: noopLogger, ...options },
    { entry: FIXTURE_ENTRY, distDir: NO_DIST, ...internals },
  );
}

/** The config inlined into a shell page, parsed. */
export function shellConfig(html: string): Record<string, unknown> {
  const match =
    /<script type="application\/json" id="bun-auth-ui-config"[^>]*>([\s\S]*?)<\/script>/.exec(
      html,
    );
  if (match === null) throw new Error("no config script in the shell");
  return JSON.parse(match[1]) as Record<string, unknown>;
}

/** An app with `ui` mounted at its base path, as a host mounts it. */
export function hosted(ui: AuthUi): BunRouter {
  const app = new BunRouter();
  app.use(ui.basePath, ui.router);
  return app;
}

/** A shell as the layout checks read it: its config and its stylesheets. */
export interface ParsedAuthShell {
  /** The inlined config. */
  config: Record<string, unknown>;
  /** Every stylesheet `<link>`. */
  styles: { href: string; integrity: string }[];
}

/** Fetches `path` from `target` and parses the shell it answers. */
export async function fetchAuthShell(
  target: { fetch: (input: string, init?: RequestInit) => Promise<Response> },
  path: string,
): Promise<{ response: Response; shell: ParsedAuthShell; html: string }> {
  const response = await target.fetch(path);
  const html = await response.text();
  const attribute = (tag: string, name: string) =>
    new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? "";
  return {
    response,
    html,
    shell: {
      config: shellConfig(html),
      styles: [...html.matchAll(/<link rel="stylesheet"[^>]*>/g)].map(
        ([tag]) => ({
          href: attribute(tag, "href"),
          integrity: attribute(tag, "integrity"),
        }),
      ),
    },
  };
}
