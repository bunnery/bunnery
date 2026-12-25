import { createClient } from "@bunnery/client";
import {
  attachCaptcha,
  solveCaptchaProblem,
} from "@bunnery/security/challenge/browser";
import { captchaRetry } from "@bunnery/security/client";

// A form: the widget is drawn in it, and its token is sent with it.
const form = document.querySelector<HTMLFormElement>("#signup")!;
attachCaptcha(form, {
  provider: "turnstile",
  field: "cf-turnstile-response",
  data: { siteKey: "1x00000000000000000000AA" },
});

// A call from code: a refusal is solved in #captcha, and the call sent again.
const api = createClient<{
  "POST /api/signup": {
    body: { email: string };
    responses: { 200: { ok: boolean } };
  };
}>({
  baseUrl: location.origin,
  middleware: [
    captchaRetry({
      solve: (problem) =>
        solveCaptchaProblem(problem, {
          element: document.querySelector<HTMLElement>("#captcha")!,
        }),
    }),
  ],
});

export const signUp = (email: string) =>
  api.post("/api/signup", { body: { email } });
