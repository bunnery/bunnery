/**
 * The site guide "Sign-in inside your React app", in a browser: its own
 * `app.tsx` bundled as its `bun build` step does, its `index.html`, and its
 * `server.ts`, run as a reader runs them.
 *
 * ```bash
 * bun auth/04-guides/react-page.ts
 * ```
 *
 * What the guide says, checked in headless Chrome:
 *
 * - **Your page around the form**: your "Acme" header and "Welcome back to
 *   Acme" heading, with `<SignInForm>`'s "Sign in" between them, inside your
 *   own `<main>`.
 * - **`/auth/mount.css` styles the form and nothing else**: the form's card
 *   has its border and radius, and your header keeps your page's font.
 * - **Signing in** as `ada@example.com` greets "Hello, Ada Lovelace", and
 *   "Sign out" brings the form back.
 * - **At 390, 768 and 1440 px**, and with reduced motion, the page fits
 *   with no sideways scroll and the form stays usable.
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
import { step, title } from "../../jobs/shared/console";
import { startGuide } from "./helpers/guide";
import {
  consoleErrors,
  emulate,
  eventually,
  fill,
  scrollsSideways,
  styleOf,
} from "./helpers/page";

const chromePath = chromeOrSkip();
title('The guide "Sign-in inside your React app", in a browser');

const guide = await startGuide("ui/how-to/sign-in-inside-your-react-app", {
  bundle: "app.tsx",
});
const pageConsole: string[] = [];
const view = await openView(chromePath, pageConsole, () => guide.stop());

/** Opens the guide's page and waits for the form. */
async function open(): Promise<boolean> {
  await view.navigate(`${guide.origin}/`);
  return view.evaluate<boolean>(waitForSelector('[name="identifier"]'));
}

try {
  /* ---------------------------------------------------------------- */
  step("Make the account the guide signs in with");
  const up = await fetch(`${guide.origin}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: guide.origin },
    body: JSON.stringify({
      name: "Ada Lovelace",
      email: "ada@example.com",
      password: "a long enough passphrase",
    }),
  });
  await up.body?.cancel();
  checkEqual("sign-up answers 200", up.status, 200);

  /* ---------------------------------------------------------------- */
  step("Your header and heading around the form");
  await view.resize(1440, 900);
  check("the form is drawn", await open());
  checkEqual(
    "header, heading, the form's heading, in your <main>",
    await view.evaluate<string[]>(
      `[document.querySelector("body > #root > header, #root header")?.textContent.trim(), ...[...document.querySelectorAll("main h1, main h2")].map((h) => h.textContent.trim())]`,
    ),
    ["Acme", "Welcome back to Acme", "Sign in"],
  );
  check(
    "the form's card is styled by mount.css",
    (await styleOf(view, ".auth-card", "border-top-left-radius")) !== "0px",
  );
  check(
    "your header keeps your page's font",
    (await styleOf(view, "#root header", "font-family"))?.includes(
      "system-ui",
    ) === true,
  );

  /* ---------------------------------------------------------------- */
  step(
    'Signing in greets "Hello, Ada Lovelace"; signing out brings the form back',
  );
  await fill(view, "identifier", "ada@example.com");
  await fill(view, "password", "a long enough passphrase");
  check(
    "Sign in is pressed",
    await view.evaluate<boolean>(button("main", "Sign in", true)),
  );
  check(
    "the greeting",
    await eventually(
      view,
      `document.querySelector("main h1")?.textContent === "Hello, Ada Lovelace"`,
    ),
  );
  check(
    "Sign out is pressed",
    await view.evaluate<boolean>(button("main", "Sign out", true)),
  );
  check(
    "the form is back",
    await eventually(
      view,
      `document.querySelector('[name="identifier"]') !== null`,
    ),
  );

  /* ---------------------------------------------------------------- */
  for (const [width, height] of [
    [390, 844],
    [768, 1024],
    [1440, 900],
  ] as const) {
    for (const reducedMotion of [false, true]) {
      step(`At ${width} px${reducedMotion ? ", with reduced motion" : ""}`);
      await emulate(view, { reducedMotion });
      await view.resize(width, height);
      check("the form is drawn", await open());
      check("no sideways scroll", !(await scrollsSideways(view)));
      check(
        "the form fits the window",
        await view.evaluate<boolean>(
          `(() => { const r = document.querySelector(".auth-card").getBoundingClientRect(); return r.left >= 0 && r.right <= window.innerWidth; })()`,
        ),
      );
    }
  }
  checkEqual("no console error", consoleErrors(pageConsole), []);
} finally {
  view.close();
  await guide.stop();
}

summary();
