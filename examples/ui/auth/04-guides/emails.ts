/**
 * The site guide "Send the e-mails and texts sign-in needs", in a browser:
 * its own `server.ts`, with its stand-in mail service writing each link to
 * `last-link.txt`, and each link opened as the person would open it.
 *
 * ```bash
 * bun auth/04-guides/emails.ts
 * ```
 *
 * What the guide says, checked in headless Chrome:
 *
 * - **The confirmation link** opens "Your e-mail address is confirmed.",
 *   and the server prints `To ada@example.com: Confirm your e-mail address`.
 * - **The reset link** opens "Set a new password".
 * - **A used or changed link** opens its page with "This link isn't valid
 *   any more. It may have been used already. Ask for a new one." and a
 *   "Send a new link" button.
 * - **The invitation** (`links.invitation(id)`) is printed as
 *   `To grace@example.com: Join Acme` and opens the invitation's page,
 *   which asks someone signed out to sign in first and brings them back.
 * - **`onAPIError.errorURL`**: better-auth's error route opens the pages'
 *   `/error`, which reads "The sign-in took too long or was started in
 *   another tab. Start again." with a way back to sign in.
 *
 * Skips, saying so, when no Chrome is found.
 */
import { join } from "node:path";
import { button, chromeOrSkip, openView } from "../../jobs/shared/browser";
import { check, checkEqual, summary } from "../../jobs/shared/check";
import { show, step, title } from "../../jobs/shared/console";
import { startGuide } from "./helpers/guide";
import { consoleErrors, waitForText } from "./helpers/page";

const chromePath = chromeOrSkip();
title('The guide "Send the e-mails and texts sign-in needs", in a browser');

const guide = await startGuide("ui/how-to/send-sign-in-emails");
const pageConsole: string[] = [];
const view = await openView(chromePath, pageConsole, () => guide.stop());
let cookie = "";

/** A JSON request to better-auth, as the pages make it, keeping the session cookie. */
async function post(path: string, body: unknown): Promise<number> {
  const response = await fetch(`${guide.origin}/api/auth${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: guide.origin,
      cookie,
    },
    body: JSON.stringify(body),
  });
  const set = response.headers.getSetCookie().map((line) => line.split(";")[0]);
  if (set.length > 0) cookie = set.join("; ");
  await response.body?.cancel();
  return response.status;
}

/** The link the stand-in mail service wrote last. */
function lastLink(): Promise<string> {
  return Bun.file(join(guide.dir, "last-link.txt")).text();
}

try {
  /* ---------------------------------------------------------------- */
  step("Sign up: the confirmation link opens the confirmed page");
  checkEqual(
    "sign-up answers 200",
    await post("/sign-up/email", {
      name: "Ada Lovelace",
      email: "ada@example.com",
      password: "a long enough passphrase",
      callbackURL: "/auth/verify-email",
    }),
    200,
  );
  check(
    "the server printed the message",
    guide.output().includes("To ada@example.com: Confirm your e-mail address"),
    guide.output(),
  );
  await view.navigate(await lastLink());
  check(
    '"Your e-mail address is confirmed."',
    await view.evaluate<boolean>(
      waitForText("Your e-mail address is confirmed."),
    ),
  );

  /* ---------------------------------------------------------------- */
  step("Forgot password: the reset link opens the reset page");
  checkEqual(
    "the reset request answers 200",
    await post("/request-password-reset", {
      email: "ada@example.com",
      redirectTo: "/auth/reset-password",
    }),
    200,
  );
  await view.navigate(await lastLink());
  check(
    '"Set a new password"',
    await view.evaluate<boolean>(waitForText("Set a new password")),
  );

  /* ---------------------------------------------------------------- */
  step("A used link: its page says so and offers a new one");
  await view.navigate(
    `${guide.origin}/api/auth/verify-email?token=used-already&callbackURL=/auth/verify-email`,
  );
  check(
    "the reason is shown",
    await view.evaluate<boolean>(
      waitForText(
        "This link isn't valid any more. It may have been used already. Ask for a new one.",
      ),
    ),
  );
  check(
    'a "Send a new link" button',
    await view.evaluate<boolean>(button("main", "Send a new link", false)),
  );

  /* ---------------------------------------------------------------- */
  step("The invitation opens its page");
  checkEqual(
    "the organization is made",
    await post("/organization/create", { name: "Acme", slug: "acme" }),
    200,
  );
  checkEqual(
    "Grace is invited",
    await post("/organization/invite-member", {
      email: "grace@example.com",
      role: "member",
    }),
    200,
  );
  check(
    "the server printed the invitation",
    guide.output().includes("To grace@example.com: Join Acme"),
    guide.output(),
  );
  const invitation = new URL(await lastLink());
  show("invitation", invitation.pathname);
  check(
    "it is links.invitation(id)",
    /^\/auth\/accept-invitation\/[^/]+$/.test(invitation.pathname),
    invitation.pathname,
  );
  await view.navigate(invitation.href);
  checkEqual(
    "the browser stays on the invitation's page",
    await view.evaluate<string>(
      `new Promise((resolve) => setTimeout(() => resolve(location.pathname), 500))`,
    ),
    invitation.pathname,
  );
  check(
    "signed out, it asks Grace to sign in first and come back",
    await view.evaluate<boolean>(
      waitForText(
        "Sign in to answer this invitation. You'll come back here after.",
      ),
    ),
  );

  /* ---------------------------------------------------------------- */
  step("errorURL: a sign-in that cannot finish lands on the pages' /error");
  await view.navigate(`${guide.origin}/api/auth/error?error=state_mismatch`);
  check(
    "the page says what happened",
    await view.evaluate<boolean>(
      waitForText(
        "The sign-in took too long or was started in another tab. Start again.",
      ),
    ),
  );
  checkEqual(
    "on the pages' error page",
    await view.evaluate<string>("location.pathname"),
    "/auth/error",
  );
  check(
    "with a way back to sign in",
    await view.evaluate<boolean>(waitForText("Go to sign in")),
  );
  checkEqual("no console error", consoleErrors(pageConsole), []);
} finally {
  view.close();
  await guide.stop();
}

summary();
