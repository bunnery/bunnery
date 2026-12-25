/**
 * The widgets of a host's own `@bunnery/security` (the embed's `captcha`
 * prop): the host imports the module, so the embed's source names no
 * optional peer a host without CAPTCHA would fail to build on.
 */
import type { AuthCaptchaModule } from "../../../lib/auth/embed.ts";
import type { CaptchaWidgets } from "./gate";

/** The widgets `load` gives, the module loaded once, when first needed. */
export function widgetsFrom(
  load: (() => Promise<AuthCaptchaModule>) | undefined,
): CaptchaWidgets | undefined {
  if (load === undefined) return undefined;
  if (typeof load !== "function") {
    throw new TypeError(
      'captcha must be a function: () => import("@bunnery/security/challenge/browser")',
    );
  }
  let module: Promise<AuthCaptchaModule> | undefined;
  const loaded = (): Promise<AuthCaptchaModule> => (module ??= load());
  return {
    loader: async (descriptor) => {
      const m = await loaded();
      return [
        m.turnstileLoader,
        m.hcaptchaLoader,
        m.recaptchaLoader,
        m.powLoader,
      ].find((loader) => loader.accepts(descriptor));
    },
    problem: async () => (await loaded()).isCaptchaProblem,
    warm: () => {
      loaded().catch(() => {
        // Loaded again when a refusal needs it.
        module = undefined;
      });
    },
  };
}
