/**
 * The site guide "Add sign-in pages to a NestJS app on Bun", in a browser:
 * its own `main.ts`, `auth.ts` and `app/` module, with its `tsconfig.json`
 * (the decorator settings NestJS needs), run as a reader runs them.
 *
 * ```bash
 * bun auth/04-guides/nest.ts
 * ```
 *
 * What the guide says, checked in headless Chrome:
 *
 * - **The printed address** is `ui.links.signIn("/me")`, and opens the
 *   sign-in page although the app's guard is on every route.
 * - **"Create one", then signing up, lands on `/me`**, which answers with
 *   your name.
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
import { consoleErrors, eventually, fill } from "./helpers/page";

const chromePath = chromeOrSkip();
title('The guide "Add sign-in pages to a NestJS app on Bun", in a browser');

const guide = await startGuide("nest/how-to/add-sign-in-pages", {
  entry: "main.ts",
  tsconfig: "tsconfig.reader.json",
});
const pageConsole: string[] = [];
const view = await openView(chromePath, pageConsole, () => guide.stop());

try {
  /* ---------------------------------------------------------------- */
  step("The printed address opens the sign-in page");
  show("printed", guide.opened);
  checkEqual(
    'it is ui.links.signIn("/me")',
    new URL(guide.opened).pathname + new URL(guide.opened).search,
    "/auth/sign-in?returnTo=%2Fme",
  );
  await view.navigate(guide.opened);
  check(
    "the sign-in form, past the guard",
    await view.evaluate<boolean>(waitForSelector('[name="identifier"]')),
  );

  /* ---------------------------------------------------------------- */
  step('"Create one", sign up, and land on /me');
  await view.evaluate(
    `[...document.querySelectorAll("a")].find((a) => a.textContent.trim() === "Create one").click()`,
  );
  check(
    "the sign-up form",
    await view.evaluate<boolean>(waitForSelector('[name="name"]')),
  );
  await fill(view, "name", "Ada Lovelace");
  await fill(view, "email", "ada@example.com");
  await fill(view, "password", "a long enough passphrase");
  check(
    "Create account is pressed",
    await view.evaluate<boolean>(button("main", "Create account", true)),
  );
  check(
    "/me answers with the name",
    await eventually(
      view,
      `location.pathname === "/me" && document.body.innerText.includes('"name":"Ada Lovelace"')`,
    ),
  );
  checkEqual(
    "the browser is on /me",
    await view.evaluate<string>("location.pathname"),
    "/me",
  );
  checkEqual("no console error", consoleErrors(pageConsole), []);
} finally {
  view.close();
  await guide.stop();
}

summary();
