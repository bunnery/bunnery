import { createClient } from "@bunnery/client";
import {
  answerChallenge,
  ChallengeAnswerError,
  executeRecaptcha,
  isCaptchaProblem,
  isChallengeProblem,
  loadCaptchaScript,
  renderCaptcha,
  solveCaptchaProblem,
  turnstileLoader,
} from "@bunnery/security/challenge/browser";
import { captchaToken } from "@bunnery/security/client";

// The page's nonce, from its strict Content Security Policy.
const nonce = document.querySelector<HTMLMetaElement>(
  "meta[name=csp-nonce]",
)?.content;

// Load Turnstile's script early, once, so the widget draws at once.
await loadCaptchaScript(turnstileLoader, { nonce });

// One widget, and its token when your code wants it.
const widget = await renderCaptcha(
  document.querySelector<HTMLElement>("#captcha")!,
  {
    provider: "turnstile",
    field: "cf-turnstile-response",
    data: { siteKey: "1x00000000000000000000AA" },
  },
  { nonce },
);

export async function sendFeedback(text: string): Promise<Response> {
  const token = await widget.token();
  const response = await fetch("/api/feedback", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-captcha-response": token,
    },
    body: JSON.stringify({ text }),
  });
  widget.reset(); // a token is good once
  return response;
}

export const closeFeedback = () => widget.remove();

// reCAPTCHA v3: a token taken as each call is sent, never at page load.
const api = createClient<{
  "POST /api/login": {
    body: { email: string; password: string };
    responses: { 200: { ok: boolean } };
  };
}>({
  baseUrl: location.origin,
  middleware: [
    captchaToken(() =>
      executeRecaptcha({ siteKey: "your-v3-site-key", action: "login", nonce }),
    ),
  ],
});

export const logIn = (email: string, password: string) =>
  api.post("/api/login", { body: { email, password } });

// A refusal your own fetch received: a CAPTCHA that draws nothing (the proof
// of work, reCAPTCHA v3) is solved without an element; a challenge is answered
// for a clearance.
export async function retryAfterRefusal(request: Request): Promise<Response> {
  const first = await fetch(request.clone());
  if (first.status !== 403) return first;
  const problem: unknown = await first.json();

  if (isCaptchaProblem(problem)) {
    const { header, token, provider } = await solveCaptchaProblem(problem, {
      nonce,
    });
    const headers = new Headers(request.headers);
    headers.set(header, token);
    if (provider !== undefined) headers.set("x-captcha-provider", provider);
    return fetch(new Request(request, { headers }));
  }

  if (isChallengeProblem(problem)) {
    try {
      const { header, clearance } = await answerChallenge(problem);
      const headers = new Headers(request.headers);
      headers.set(header, clearance);
      return fetch(new Request(request, { headers }));
    } catch (error) {
      if (error instanceof ChallengeAnswerError)
        console.warn(error.message, error.status);
      throw error;
    }
  }

  return first;
}
