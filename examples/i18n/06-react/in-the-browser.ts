/**
 * React in a real browser: a page bundled with `Bun.build`, its French
 * loaded from the server's `i18nRoutes`, and a language picker that
 * remembers the reader's choice. Driven in headless Chrome; skips itself
 * without one. Each step is asserted.
 *
 * ```bash
 * bun 06-react/in-the-browser.ts
 * ```
 *
 * - The page's own instance loads a language with a source function, so the
 *   translator's key (if the server has one) never reaches the browser. Text
 *   that arrives later re-renders the components.
 * - With `storageKey`, `setLocale()` keeps the choice in `localStorage`, and
 *   it wins over the `locale` prop on the next visit; `setLocale("auto")`
 *   forgets it.
 * - `root` gets the locale's `lang` and `dir`: here the page's `<html>`.
 */
import { join } from "node:path";
import { BunHttpAdapter } from "@bunnery/common";
import { createI18n } from "@bunnery/i18n";
import { i18nRoutes } from "@bunnery/i18n/http";
import { check, checkEqual, summary } from "../shared/check";
import { chromeOrSkip, openView, until } from "../shared/browser";
import { show, step, title } from "../shared/console";
import { BASKET } from "./helpers/messages";

title("Translated text in a browser");

const chrome = chromeOrSkip();

// The server's instance holds the French the page loads.
const server = createI18n({
  catalogues: [BASKET],
  messages: {
    fr: {
      "basket.items":
        "{count, plural, one {# article} many {# d’articles} other {# articles}}",
      "basket.language": "Langue",
    },
  },
});

const built = await Bun.build({
  entrypoints: [join(import.meta.dir, "helpers", "page.ts")],
  target: "browser",
  define: { "process.env.NODE_ENV": '"production"' },
});
if (!built.success)
  throw new AggregateError(built.logs, "the page did not build");
const script = await built.outputs[0].text();

const tableRequests: string[] = [];
const app = new BunHttpAdapter();
app.use("/i18n", (req, _res, next) => {
  tableRequests.push(req.path);
  next();
});
app.use("/i18n", i18nRoutes(server));
app.get("/page.js", (_req, res) => res.type("js").send(script));
app.get("/", (_req, res) =>
  res
    .type("html")
    .send(
      '<!doctype html><html><body><div id="app"></div><script src="/page.js"></script></body></html>',
    ),
);
await app.listen(0, "127.0.0.1");
const origin = `http://127.0.0.1:${app.server!.port}`;

const pageConsole: string[] = [];
const view = await openView(chrome, pageConsole);

/** Picks a language in the page's select, as a reader would. */
const pick = (tag: string) =>
  view.evaluate(`(() => {
    const select = document.getElementById("picker");
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(select, ${JSON.stringify(tag)});
    select.dispatchEvent(new Event("change", { bubbles: true }));
  })()`);
const text = () =>
  view.evaluate<string | null>(
    `document.getElementById("items")?.textContent ?? null`,
  );
const html = () =>
  view.evaluate<{ lang: string | null; dir: string | null }>(
    `({ lang: document.documentElement.getAttribute("lang"), dir: document.documentElement.getAttribute("dir") })`,
  );

try {
  /* ---------------------------------------------------------------- */
  step("The locale prop, and French arriving from the server");

  await view.navigate(origin);
  check(
    "the French arrived",
    await view.evaluate<boolean>(
      until(`document.getElementById("items")?.textContent === "2 articles"`),
    ),
    await text(),
  );
  checkEqual("<html> took French", await html(), { lang: "fr", dir: "ltr" });
  check(
    "the table was loaded from /i18n",
    tableRequests.includes("/i18n/fr.json") ||
      tableRequests.some((each) => each.endsWith("fr.json")),
    tableRequests,
  );

  /* ---------------------------------------------------------------- */
  step("The reader picks German: kept in localStorage");

  await pick("de");
  check(
    "German shows",
    await view.evaluate<boolean>(
      until(`document.getElementById("items")?.textContent === "2 Artikel"`),
    ),
    await text(),
  );
  checkEqual(
    "stored",
    await view.evaluate<string | null>(`localStorage.getItem("lang")`),
    "de",
  );
  checkEqual("<html> took German", await html(), { lang: "de", dir: "ltr" });

  await view.navigate(origin);
  check(
    "after a reload the stored choice wins over the locale prop",
    await view.evaluate<boolean>(
      until(`document.getElementById("items")?.textContent === "2 Artikel"`),
    ),
    await text(),
  );

  /* ---------------------------------------------------------------- */
  step("Arabic: right to left, with English for what it lacks");

  await pick("ar");
  check(
    "<html> is right to left",
    await view.evaluate<boolean>(
      until(`document.documentElement.dir === "rtl"`),
    ),
    await html(),
  );
  checkEqual("lang", (await html()).lang, "ar");
  checkEqual("a key Arabic lacks shows its English", await text(), "2 items");
  const label = await view.evaluate<string>(
    `document.querySelector("label").firstChild.textContent`,
  );
  checkEqual("a key it has shows in Arabic", label, "اللغة");

  /* ---------------------------------------------------------------- */
  step('setLocale("auto") forgets the choice');

  await pick("auto");
  check(
    "back to the locale prop",
    await view.evaluate<boolean>(
      until(`document.getElementById("items")?.textContent === "2 articles"`),
    ),
    await text(),
  );
  checkEqual(
    "nothing stored",
    await view.evaluate<string | null>(`localStorage.getItem("lang")`),
    null,
  );
  show(
    "page console",
    pageConsole.filter((line) => line.startsWith("error")),
  );
  checkEqual(
    "no errors in the page",
    pageConsole.filter((line) => line.startsWith("error")),
    [],
  );
} finally {
  view.close();
  await app.close();
}

summary();
