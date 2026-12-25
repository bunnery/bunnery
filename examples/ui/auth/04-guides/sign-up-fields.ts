/**
 * The site guide "Add your own sign-up fields", in a browser: its own
 * `server.ts`, run as a reader runs it, and the sign-up page it serves.
 *
 * ```bash
 * bun auth/04-guides/sign-up-fields.ts
 * ```
 *
 * What the guide says a browser shows, checked in headless Chrome:
 *
 * - **The form shows Company, Plan and Team size**: the fields
 *   `authFields()` declares, with `authUi({ fields })`'s "Team size" for
 *   `seats`, after the page's own name, e-mail and password.
 * - **The same rules, checked before anything is sent**: with the rest
 *   filled in and `0` in Team size, "Create account" shows "Use 1 or more."
 *   under it, the message the server gives a request that sends it (the
 *   guide's `curl` step), and no account is made.
 * - **At a phone's width**, the form fits with no sideways scroll.
 *
 * Skips, saying so, when no Chrome is found.
 */
import {
  button,
  chromeOrSkip,
  openView,
  waitForSelector,
} from "../../jobs/shared/browser";
import { check, checkEqual, summary } from "../../jobs/shared/check";
import { show, step, title } from "../../jobs/shared/console";
import { startGuide } from "./helpers/guide";
import {
  consoleErrors,
  eventually,
  fieldLabels,
  fill,
  scrollsSideways,
} from "./helpers/page";

const chromePath = chromeOrSkip();
title('The guide "Add your own sign-up fields", in a browser');

const guide = await startGuide("ui/how-to/add-your-own-sign-up-fields");
const pageConsole: string[] = [];
const view = await openView(chromePath, pageConsole, () => guide.stop());

try {
  /* ---------------------------------------------------------------- */
  step("The sign-up page shows Company, Plan and Team size");
  await view.navigate(`${guide.origin}/auth/sign-up`);
  check(
    "the form is drawn",
    await view.evaluate<boolean>(waitForSelector('[name="seats"]')),
  );
  const labels = await fieldLabels(view);
  show("labels", labels);
  checkEqual(
    "the guide's three fields come after the page's own, in order",
    labels.slice(-3),
    ["Company", "Plan", "Team size"],
  );

  /* ---------------------------------------------------------------- */
  step('"Create account" with 0 in Team size: "Use 1 or more.", nothing sent');
  await fill(view, "name", "Ada Lovelace");
  await fill(view, "email", "ada@example.com");
  await fill(view, "password", "a long enough passphrase");
  await fill(view, "seats", "0");
  check(
    "Create account is pressed",
    await view.evaluate<boolean>(button("main", "Create account", true)),
  );
  check(
    "the message appears under Team size",
    await eventually(
      view,
      `document.getElementById("field-seats-error")?.textContent.trim() === "Use 1 or more."`,
      5_000,
    ),
  );
  checkEqual(
    "the page is still the sign-up page",
    await view.evaluate<string>("location.pathname"),
    "/auth/sign-up",
  );
  const signIn = await fetch(`${guide.origin}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: guide.origin },
    body: JSON.stringify({
      email: "ada@example.com",
      password: "a long enough passphrase",
    }),
  });
  await signIn.body?.cancel();
  check(
    "no account was made: signing in with it is refused",
    signIn.status !== 200,
    signIn.status,
  );

  /* ---------------------------------------------------------------- */
  step("At 390 px the form fits");
  await view.resize(390, 844);
  check("no sideways scroll", !(await scrollsSideways(view)));
  checkEqual("no console error", consoleErrors(pageConsole), []);
} finally {
  view.close();
  await guide.stop();
}

summary();
