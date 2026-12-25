/**
 * The options every served UI takes, asserted on the jobs UI, the security
 * UI and the docs viewer alike: one `UiServerOptions` wrapper and one
 * `UiAuthorize` for all three, `brand`, `imageSources` and `stylesheet`,
 * `csrfHeader: false`, `layout.density`, the security UI's `sections`, and
 * every refusal. `06-browser/frame-and-sections.ts` shows what `shell`,
 * `brand` and `sections` draw.
 *
 * ```bash
 * bun 10-options/shared-options.ts
 * ```
 *
 * - `UiServerOptions` is the type of what every UI's server function shares,
 *   so an app can write its admin pages' options once.
 * - A served page has its own CSP: `imageSources` adds origins to its
 *   `img-src`, so a brand logo can live on a CDN, and `stylesheet` links a
 *   file of yours after the UI's own, so its rules win.
 * - Each option is checked when the UI is created, and refused with the
 *   UI's `ConfigError`.
 */
import { generateKeyPairSync } from "node:crypto";
import { BunHttpAdapter } from "@bunnery/common";
import { BunJobs, createJobsApi, MemoryDriver } from "@bunnery/jobs";
import { createSecurityApi } from "@bunnery/security/control";
import { memoryStore } from "@bunnery/security/store";
import { docsUi } from "@bunnery/ui/docs";
import { jobsUi } from "@bunnery/ui/jobs";
import type { UiAuthorize, UiServerOptions } from "@bunnery/ui/jobs";
import { securityUi } from "@bunnery/ui/security";
import { check, checkEqual, checkRejects, summary } from "../shared/check";
import { step, title } from "../shared/console";
import { cspDirectives } from "../shared/shell";

title("The options every served UI takes");

// The jobs UI throws @bunnery/jobs' ConfigError (code CONFIG); the security
// UI and the docs viewer @bunnery/common's, which carries no code.
const CONFIG = { name: "ConfigError" } as const;

const jobs = new BunJobs({
  namespace: "examples-ui-shared",
  driver: new MemoryDriver(),
  publishEvents: true,
});
const jobsApi = createJobsApi({
  jobs,
  basePath: "/admin/jobs-api",
  authorize: () => true,
});
const securityApi = createSecurityApi({
  store: memoryStore(),
  basePath: "/admin/security-api",
  authenticate: (req) => {
    const id = req.request.headers.get("x-op");
    return id === null ? null : { id, name: id };
  },
  owners: ["alice"],
  allowWithoutStepUp: true,
  signing: {
    keyId: "sk_example",
    privateKey: generateKeyPairSync("ed25519").privateKey,
  },
  audit: {
    signing: {
      keyId: "ak_example",
      privateKey: generateKeyPairSync("ed25519").privateKey,
    },
    allowNoExternalCheckpoints: true,
  },
  bans: { secret: "fleet-keying-secret-for-the-example-0123456789" },
  logger: () => {},
});
const shopDocument = {
  openapi: "3.1.0",
  info: { title: "Shop API", version: "1.0.0" },
  paths: {},
};

/** One check for every admin page: an operator header, else a 401. */
const authorize: UiAuthorize = (req) =>
  !req.get("x-op")
    ? { allow: false, status: 401, reason: "Sign in first" }
    : true;

/**
 * What every admin page of this app shares, written once. `authorize` is
 * each UI's own option, beside it: one function fits all three.
 */
const shared = {
  brand: {
    name: "Acme",
    logo: "https://cdn.acme.example/acme.svg",
    homeUrl: "https://acme.example",
  },
  imageSources: ["https://cdn.acme.example"],
  stylesheet: "/brand.css",
  layout: { density: "comfortable" },
  logger: () => {},
} satisfies UiServerOptions;

const uis = {
  jobs: jobsUi({ api: jobsApi, basePath: "/admin/jobs", authorize, ...shared }),
  security: securityUi({
    api: securityApi,
    basePath: "/admin/security",
    sections: { agents: false, sessions: false },
    authorize,
    ...shared,
  }),
  docs: docsUi({
    document: () => shopDocument,
    basePath: "/admin/docs",
    csrfHeader: false,
    authorize,
    ...shared,
  }),
};

const app = new BunHttpAdapter();
app.use(jobsApi.basePath, jobsApi.router);
app.use(securityApi.basePath, securityApi.router);
for (const ui of Object.values(uis)) app.use(ui.basePath, ui.router);

/** What any UI's page holds: its title, its stylesheets and its configuration. */
interface Page {
  title: string;
  styles: { href: string; integrity: string }[];
  config: {
    csrfHeader: string | false;
    layout: { density: string };
    [key: string]: unknown;
  };
}

/** One UI's page, as an operator asks for it. */
async function served(ui: { basePath: string }) {
  const response = await app.fetch(ui.basePath, {
    headers: { "x-op": "alice" },
  });
  const html = await response.text();
  const attribute = (tag: string, name: string) =>
    new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? "";
  const shell: Page = {
    title: /<title>([\s\S]*?)<\/title>/.exec(html)?.[1] ?? "",
    styles: [...html.matchAll(/<link rel="stylesheet"[^>]*>/g)].map(
      ([tag]) => ({
        href: attribute(tag, "href"),
        integrity: attribute(tag, "integrity"),
      }),
    ),
    config: JSON.parse(
      /<script type="application\/json" id="[^"]+"[^>]*>([\s\S]*?)<\/script>/.exec(
        html,
      )?.[1] ?? "null",
    ) as Page["config"],
  };
  return { response, html, shell };
}

/* ------------------------------------------------------------------ */
step("One UiAuthorize for every UI");

for (const [name, ui] of Object.entries(uis)) {
  const denied = await app.fetch(ui.basePath);
  checkEqual(`${name}: no operator, a 401`, denied.status, 401);
  checkEqual(
    `${name}: as a problem`,
    ((await denied.json()) as { code: string }).code,
    "UNAUTHORIZED",
  );
  const { response } = await served(ui);
  checkEqual(`${name}: an operator gets the page`, response.status, 200);
}

/* ------------------------------------------------------------------ */
step("brand: the page's title, and its logo on a CDN");

for (const [name, ui] of Object.entries(uis)) {
  const { shell, response } = await served(ui);
  check(
    `${name}: "<title> · Acme"`,
    shell.title.endsWith(" · Acme"),
    shell.title,
  );
  const imgSrc =
    cspDirectives(response.headers.get("content-security-policy"))["img-src"] ??
    [];
  checkEqual(`${name}: the CDN joins img-src`, imgSrc, [
    "'self'",
    "data:",
    "https://cdn.acme.example",
  ]);
}

/* ------------------------------------------------------------------ */
step("stylesheet: linked after the UI's own, with no integrity");

for (const [name, ui] of Object.entries(uis)) {
  const { shell } = await served(ui);
  const last = shell.styles.at(-1);
  checkEqual(`${name}: the last stylesheet is yours`, last, {
    href: "/brand.css",
    integrity: "",
  });
  check(`${name}: after the UI's own`, shell.styles.length >= 2, shell.styles);
}

/* ------------------------------------------------------------------ */
step("csrfHeader: false, density, and the security UI's sections");

const docsPage = await served(uis.docs);
checkEqual(
  "csrfHeader: false, so the docs viewer sends none",
  docsPage.shell.config.csrfHeader,
  null,
);
const jobsPage = await served(uis.jobs);
checkEqual(
  "density in the page's layout",
  jobsPage.shell.config.layout.density,
  "comfortable",
);
const securityPage = await served(uis.security);
check(
  "the security UI's sections turned off",
  JSON.stringify(securityPage.shell.config).includes('"agents":false'),
  securityPage.shell.config,
);

/* ------------------------------------------------------------------ */
step("Refusals");

const each = {
  jobs: (options: UiServerOptions) => jobsUi({ api: jobsApi, ...options }),
  security: (options: UiServerOptions) =>
    securityUi({ api: securityApi, ...options }),
  docs: (options: UiServerOptions) =>
    docsUi({ document: () => shopDocument, ...options }),
};
for (const [name, make] of Object.entries(each)) {
  await checkRejects(
    `${name}: a brand without a name`,
    () => make({ brand: { name: "" } }),
    CONFIG,
  );
  await checkRejects(
    `${name}: a logo on another origin, not in imageSources`,
    () =>
      make({
        brand: { name: "Acme", logo: "https://cdn.acme.example/acme.svg" },
      }),
    CONFIG,
  );
  await checkRejects(
    `${name}: a homeUrl that is neither a path nor http(s)`,
    () => make({ brand: { name: "Acme", homeUrl: "javascript:alert(1)" } }),
    CONFIG,
  );
  await checkRejects(
    `${name}: an image source with a path`,
    () => make({ imageSources: ["https://cdn.acme.example/images"] }),
    CONFIG,
  );
  await checkRejects(
    `${name}: a stylesheet on another origin`,
    () => make({ stylesheet: "https://cdn.acme.example/brand.css" }),
    CONFIG,
  );
  await checkRejects(
    `${name}: a density outside compact and comfortable`,
    () => make({ layout: { density: "roomy" as "compact" } }),
    CONFIG,
  );
  await checkRejects(
    `${name}: an unknown shell`,
    () => make({ shell: "half" as "none" }),
    CONFIG,
  );
}
await checkRejects(
  "security: an unknown section id",
  () => securityUi({ api: securityApi, sections: { nothing: false } as never }),
  CONFIG,
);
await checkRejects(
  "security: a section value that is not a boolean",
  () => securityUi({ api: securityApi, sections: { agents: "no" } as never }),
  CONFIG,
);

await jobs.close();
summary();
