/**
 * The docs viewer in your own look: a `theme` with colours, a `font` and a
 * corner `radius`, on `docsUi()` and on @bunnery/common's `docsRouter`
 * `"self-hosted"` viewer, which passes it through. Each step reads the
 * stylesheet the page links.
 *
 * ```bash
 * bun 04-theme/theme.ts
 * ```
 *
 * - A theme object (`{ mode?, light?, dark?, font?, radius? }`) is served as
 *   `<basePath>/assets/theme-<hash>.css`, linked after the viewer's own
 *   styles: the colours per scheme, and `font` (`--font-sans`) and `radius`
 *   (`--radius`, and half of it as `--radius-sm`) in both.
 * - The same bytes give the same file name, so a page can cache it for good.
 * - A pair of colours below WCAG AA contrast is a warning on the router's
 *   logger at the first page request; the page is still served.
 * - A `font` that is not a CSS `font-family` list, or a `radius` that is not
 *   a whole number of pixels from 0 to 32, is a `ConfigError` when the
 *   viewer is made.
 */
import { BunRouter, createTestLogger } from "@bunnery/common";
import type { OpenApiDocument } from "@bunnery/common/lib/docs";
import { docsRouter } from "@bunnery/common/lib/docs";
import { docsUi } from "@bunnery/ui/docs";
import {
  check,
  checkEqual,
  checkRejects,
  summary,
} from "../../jobs/shared/check";
import { show, step, title } from "../../jobs/shared/console";

title("The docs viewer's theme: colours, font and radius");

const shopDocument: OpenApiDocument = {
  openapi: "3.1.2",
  info: { title: "Shop API", version: "1.0.0" },
  paths: {
    "/orders": {
      get: {
        summary: "List orders",
        responses: { "200": { description: "OK" } },
      },
    },
  },
};

const theme = {
  mode: "light",
  light: { accent: "#7c3aed" },
  dark: { accent: "#c4b5fd" },
  font: '"Inter", system-ui, sans-serif',
  radius: 12,
} as const;

/** The page at `path`, and the theme stylesheet it links. */
async function themed(router: { fetch: BunRouter["fetch"] }, path: string) {
  const html = await (await router.fetch(path)).text();
  const href = /href="([^"]*\/assets\/theme-[^"]+\.css)"/.exec(html)?.[1];
  if (href === undefined) return { href, css: "" };
  const response = await router.fetch(href);
  return {
    href,
    css: await response.text(),
    cacheControl: response.headers.get("cache-control"),
  };
}

/* ------------------------------------------------------------------ */
step("docsUi({ theme: { light, dark, font, radius } })");

const ui = docsUi({
  document: () => shopDocument,
  basePath: "/docs",
  csrfHeader: false,
  theme,
});
const app = new BunRouter();
app.use(ui.basePath, ui.router);
const page = await themed(app, "/docs");
show("the stylesheet it links", page.href);
show("its rules", page.css);
check(
  "a theme-<hash>.css under the viewer's assets",
  /^\/docs\/assets\/theme-[\w-]+\.css$/.test(page.href ?? ""),
  page.href,
);
checkEqual(
  "font and radius, with half the radius for small corners",
  [
    page.css.includes('--font-sans: "Inter", system-ui, sans-serif;'),
    page.css.includes("--radius: 12px;"),
    page.css.includes("--radius-sm: 6px;"),
  ],
  [true, true, true],
);
checkEqual(
  "each scheme's accent",
  [page.css.includes("#7c3aed"), page.css.includes("#c4b5fd")],
  [true, true],
);
check(
  "cached for good, since its name changes with its bytes",
  (page.cacheControl ?? "").includes("immutable"),
  page.cacheControl,
);

/* ------------------------------------------------------------------ */
step(
  'docsRouter({ viewer: { name: "self-hosted", theme } }) passes it through',
);

const { logger, events } = createTestLogger();
const hosted = docsRouter({
  openapi: () => shopDocument,
  viewer: { openapi: { name: "self-hosted", theme } },
});
// The viewer logs on the router docsRouter() returns.
hosted.setLogger(logger);
const root = new BunRouter();
root.use("/reference", hosted);
const reference = await themed(root, "/reference");
checkEqual(
  "the same theme, the same stylesheet name",
  reference.href?.split("/").at(-1),
  page.href?.split("/").at(-1),
);
checkEqual("no warning for a readable theme", events.length, 0);

/* ------------------------------------------------------------------ */
step("a colour too faint to read: a warning, the page still served");

const faintLog = createTestLogger();
const faintDocs = docsRouter({
  openapi: () => shopDocument,
  viewer: {
    openapi: {
      name: "self-hosted",
      theme: { light: { text: "#eeeeee" } },
    },
  },
});
faintDocs.setLogger(faintLog.logger);
const faint = new BunRouter();
faint.use("/reference", faintDocs);
const faintPage = await faint.fetch("/reference");
const warnings = faintLog.events.filter((event) => event.level === "warn");
show(
  "the warnings",
  warnings.map((event) => event.message),
);
checkEqual(
  "served, with a warning naming the pair and its ratio",
  [
    faintPage.status,
    warnings.some((event) =>
      /theme\.light: text #eeeeee on surface #ffffff is [\d.]+:1, below 4\.5:1/.test(
        event.message,
      ),
    ),
  ],
  [200, true],
);

/* ------------------------------------------------------------------ */
step("Refusals, when the viewer is made");

const CONFIG = { name: "ConfigError" };
const make = (shape: { font?: string; radius?: number }) =>
  docsUi({
    document: () => shopDocument,
    csrfHeader: false,
    theme: shape,
  });
await checkRejects(
  "a font that is not a font-family list",
  () => make({ font: "Inter; color: red" }),
  {
    ...CONFIG,
    message: /theme\.font must be a CSS font-family list/,
  },
);
await checkRejects("a radius past 32", () => make({ radius: 40 }), {
  ...CONFIG,
  message: /theme\.radius must be a whole number of CSS pixels from 0 to 32/,
});
await checkRejects("a radius that is not whole", () => make({ radius: 2.5 }), {
  ...CONFIG,
  message: /theme\.radius/,
});

summary();
