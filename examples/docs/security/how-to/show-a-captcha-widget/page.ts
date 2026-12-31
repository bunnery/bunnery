import {
  attachCaptcha,
  isCaptchaProblem,
} from "@bunnery/security/challenge/browser";

// The nonce the server put in the page.
const meta = document.querySelector<HTMLMetaElement>("meta[name=csp-nonce]");
const nonce = meta?.content;
const form = document.querySelector<HTMLFormElement>("#feedback")!;

// Ask once with no token: the refusal names the widget.
const refusal = await fetch(form.action, { method: "POST" });
const problem: unknown = await refusal.json();

if (isCaptchaProblem(problem)) {
  const [widget] = problem.captcha.providers;
  // Draws it in the form, and holds each submission until
  // its token is in the form's field.
  attachCaptcha(form, widget, { nonce });
}
