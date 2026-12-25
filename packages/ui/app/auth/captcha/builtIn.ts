/**
 * The widgets the bundled pages draw (the served page and the prebuilt
 * mount): each provider is a chunk of its own, loaded when a request first
 * needs it. Not reached from the embed, whose host passes its own
 * `@bunnery/security` (`./fromModule`).
 */
import type { CaptchaLoader } from "@bunnery/security/challenge/browser";
import type { CaptchaWidgets } from "./gate";

/** Each hosted provider's chunk, by the form field its token fills. */
const BY_FIELD: Readonly<
  Record<string, () => Promise<{ loader: CaptchaLoader }>>
> = {
  "cf-turnstile-response": () => import("./providers/turnstile"),
  "h-captcha-response": () => import("./providers/hcaptcha"),
  "g-recaptcha-response": () => import("./providers/recaptcha"),
};

/** The bundled pages' widgets. */
export const BUILT_IN_WIDGETS: CaptchaWidgets = {
  loader: async (descriptor) => {
    const load =
      BY_FIELD[descriptor.field] ?? (() => import("./providers/pow"));
    const { loader } = await load();
    return loader.accepts(descriptor) ? loader : undefined;
  },
  problem: async () => (await import("./providers/problem")).isCaptchaProblem,
  // The problem reader and the proof of work, the provider this server
  // answers itself; a hosted provider's widget loads from its own servers.
  warm: () => {
    import("./providers/problem").catch(() => undefined);
    import("./providers/pow").catch(() => undefined);
  },
};
