/**
 * The site guide "Brand the sign-in pages", in a browser: its own
 * `server.ts`, run as a reader runs it, and the sign-in page it serves.
 *
 * ```bash
 * bun auth/04-guides/brand.ts
 * ```
 *
 * What the guide says a browser shows, checked in headless Chrome:
 *
 * - **Your logo**, linking to `homeUrl`.
 * - **Your words**: "Welcome back" as the heading, and in the tab with your
 *   name, "Welcome back · Acme"; the address field suggesting
 *   `ada@acme.example`.
 * - **Your colours**: the button in the light theme's teal (`#0f766e`), and
 *   with the system in dark mode the dark theme's (`#2dd4bf`, its text
 *   `#04201c`).
 * - **No colour warning** at start-up: the guide's colour pairs are
 *   readable (@bunnery/auth's advice about the better-auth setup is printed
 *   through the same `logger`, and is not about the theme).
 *
 * Skips, saying so, when no Chrome is found.
 */
import {
  chromeOrSkip,
  openView,
  waitForSelector,
} from "../../jobs/shared/browser";
import { check, checkEqual, summary } from "../../jobs/shared/check";
import { step, title } from "../../jobs/shared/console";
import { startGuide } from "./helpers/guide";
import { consoleErrors, emulate, styleOf } from "./helpers/page";

const chromePath = chromeOrSkip();
title('The guide "Brand the sign-in pages", in a browser');

const guide = await startGuide("ui/how-to/brand-the-sign-in-pages");
const pageConsole: string[] = [];
const view = await openView(chromePath, pageConsole, () => guide.stop());
/** The sign-in page's submit button. */
const SUBMIT = 'button[type="submit"]';

try {
  /* ---------------------------------------------------------------- */
  step("Your name and logo");
  await emulate(view, { colorScheme: "light" });
  await view.navigate(`${guide.origin}/auth/sign-in`);
  check(
    "the page is drawn",
    await view.evaluate<boolean>(waitForSelector('[name="identifier"]')),
  );
  checkEqual(
    "the tab's title",
    await view.evaluate<string>("document.title"),
    "Welcome back · Acme",
  );
  checkEqual(
    "the logo, linking home",
    await view.evaluate<string | null>(
      `document.querySelector('a[href="/"] img')?.getAttribute("src").split(",")[0] ?? null`,
    ),
    "data:image/svg+xml",
  );

  /* ---------------------------------------------------------------- */
  step("Your words");
  checkEqual(
    "the heading",
    await view.evaluate<string | null>(
      `document.querySelector(".auth-title")?.textContent.trim() ?? null`,
    ),
    "Welcome back",
  );
  checkEqual(
    "the address field's example",
    await view.evaluate<string | null>(
      `document.querySelector('[name="identifier"]').getAttribute("placeholder")`,
    ),
    "ada@acme.example",
  );

  /* ---------------------------------------------------------------- */
  step("Your colours, light then dark");
  checkEqual(
    "the button in the light teal",
    await styleOf(view, SUBMIT, "background-color"),
    "rgb(15, 118, 110)",
  );
  await emulate(view, { colorScheme: "dark" });
  await view.evaluate(
    `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))`,
  );
  checkEqual(
    "the button in the dark teal",
    await styleOf(view, SUBMIT, "background-color"),
    "rgb(45, 212, 191)",
  );
  checkEqual(
    "its text in the dark theme's accentContrast",
    await styleOf(view, SUBMIT, "color"),
    "rgb(4, 32, 28)",
  );

  /* ---------------------------------------------------------------- */
  step("No colour warning at start-up");
  check(
    "the server printed no theme warning",
    !/^warn: theme\./m.test(guide.output()),
    guide.output(),
  );
  checkEqual("no console error", consoleErrors(pageConsole), []);
} finally {
  view.close();
  await guide.stop();
}

summary();
