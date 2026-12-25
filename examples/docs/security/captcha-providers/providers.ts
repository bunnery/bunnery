import {
  captchaProviders,
  friendlyCaptcha,
  hcaptcha,
  powChallenge,
  recaptcha,
  recaptchaEnterprise,
  turnstile,
} from "@bunnery/security/challenge";

const env = (name: string) => Bun.env[name] ?? "";

// Register the ones you use; the first is the default.
export const captcha = captchaProviders({
  turnstile: turnstile({
    siteKey: env("TURNSTILE_SITE_KEY"),
    secret: env("TURNSTILE_SECRET"),
  }),
  hcaptcha: hcaptcha({
    siteKey: env("HCAPTCHA_SITE_KEY"),
    secret: env("HCAPTCHA_SECRET"),
  }),
  recaptcha: recaptcha({
    version: 3,
    siteKey: env("RECAPTCHA_SITE_KEY"),
    secret: env("RECAPTCHA_SECRET"),
    action: "login",
    minScore: 0.5,
  }),
  enterprise: recaptchaEnterprise({
    project: env("RECAPTCHA_PROJECT"),
    siteKey: env("RECAPTCHA_ENTERPRISE_SITE_KEY"),
    apiKey: env("RECAPTCHA_API_KEY"),
  }),
  friendly: friendlyCaptcha({
    siteKey: env("FRIENDLY_SITE_KEY"),
    apiKey: env("FRIENDLY_API_KEY"),
    endpoint: "eu",
  }),
  pow: powChallenge({
    secret: env("POW_SECRET"),
  }),
});
