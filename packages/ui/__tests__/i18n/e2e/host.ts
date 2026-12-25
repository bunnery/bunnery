/**
 * The host the languages e2e drives (`locales.e2e.test.ts`): the jobs UI,
 * the security UI and the docs viewer served by their own servers, each at
 * a path per language, against real APIs on one adapter, plus a host page
 * that mounts the jobs UI (`mountJobsUi`) and keeps its handle on
 * `window.__host`, so a test can call `setLocale()`.
 *
 * - `/<ui>-<tag>`: the UI with `locale` fixed to `en-XA` (`-xa`), `ar-XB`
 *   (`-xb`), or `ar` (`-ar`, the host's own Arabic for a few keys over the
 *   right-to-left layout);
 * - `/<ui>`: `locale: "auto"`, offering English, French and the two
 *   pseudo-locales, with French messages of the host's own, so the picker
 *   shows and `Accept-Language` is negotiated;
 * - `/jobs-en`, `/jobs-fr`: the jobs UI in English, and in French with the
 *   host's French for a problem's code, for the problems' headings;
 * - `/host-jobs`: a page of the host's own, mounting the jobs UI in `en-XA`.
 */
import type { RouterHandler } from "@bunnery/common";
import { BunHttpAdapter, noopLogger } from "@bunnery/common";
import { BunJobs, createJobsApi, MemoryDriver } from "@bunnery/jobs";
import { DEFAULT_ENTRY as DOCS_ENTRY } from "../../../lib/docs/assets";
import { createDocsUi } from "../../../lib/docs/docsUi";
import { DEFAULT_ENTRY as JOBS_ENTRY } from "../../../lib/jobs/assets";
import { createJobsUi, jobsUiMountTags } from "../../../lib/jobs/jobsUi";
import { DEFAULT_ENTRY as SECURITY_ENTRY } from "../../../lib/security/assets";
import { createSecurityUi } from "../../../lib/security/securityUi";
import { memorySecurityApi } from "../../security/server/helpers";

/** The UIs served, by the first segment of their paths. */
export const LOCALE_UIS = ["jobs", "security", "docs"] as const;

/** One of {@link LOCALE_UIS}. */
export type LocaleUi = (typeof LOCALE_UIS)[number];

/** The fixed languages, by path suffix. */
export const FIXED = { xa: "en-XA", xb: "ar-XB", ar: "ar" } as const;

/** The host's French: a nav label of each UI and a problem's heading, enough to see each switch. */
export const FRENCH: Readonly<
  Record<LocaleUi, Readonly<Record<string, string>>>
> = {
  jobs: {
    "jobs.problems.QUEUE_NOT_FOUND": "File introuvable",
    "jobs.queue.loadError": "Impossible de charger la file {queue}",
    "kit.error.retry": "Réessayer",
  },
  security: { "kit.error.retry": "Réessayer" },
  docs: { "kit.error.retry": "Réessayer" },
};

/** The host's Arabic for one key of each UI's kit: the `ar` fixture's words over its right-to-left layout. */
export const ARABIC: Readonly<Record<string, string>> = {
  "kit.error.retry": "أعد المحاولة",
};

/** A small OpenAPI document for the docs viewer. */
const DOCUMENT = {
  openapi: "3.1.0",
  info: { title: "Pets", version: "1.0.0" },
  paths: {
    "/pets": {
      get: {
        operationId: "listPets",
        tags: ["Pets"],
        summary: "List the pets",
        parameters: [
          {
            name: "limit",
            in: "query",
            schema: { type: "integer", maximum: 100 },
          },
        ],
        responses: { "200": { description: "The pets" } },
      },
    },
  },
};

/** What {@link startLocaleHost} returns. */
export interface LocaleHost {
  /** `http://127.0.0.1:<port>`. */
  readonly origin: string;
  /** Stops it. */
  readonly close: () => Promise<void>;
}

/** The page that mounts the jobs UI in `en-XA`; the handle is `window.__host.ui`. */
function hostPage(
  nonce: string,
  tags: { html: string; module: { href: string } },
  options: unknown,
): string {
  const script = `
import { mountJobsUi } from ${JSON.stringify(tags.module.href)};
const options = JSON.parse(document.getElementById("host-config").textContent);
window.__host = { violations: [] };
document.addEventListener("securitypolicyviolation", (event) => window.__host.violations.push(event.violatedDirective));
window.__host.ui = mountJobsUi(document.getElementById("content"), options);
`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Acme admin</title>
${tags.html}
</head>
<body>
<header><p>Acme admin</p></header>
<main id="content"></main>
<script type="application/json" id="host-config">${JSON.stringify(options).replaceAll("<", "\\u003c")}</script>
<script type="module" nonce="${nonce}">${script}</script>
</body>
</html>`;
}

/** Starts the APIs, every UI at every path, and the host page. */
export async function startLocaleHost(): Promise<LocaleHost> {
  const jobs = new BunJobs({
    namespace: `ui-locales-e2e-${crypto.randomUUID().slice(0, 8)}`,
    driver: new MemoryDriver(),
    logger: noopLogger,
  });
  const jobsApi = createJobsApi({
    jobs,
    basePath: "/jobs-api",
    mode: "jobs",
    authorize: () => true,
    logger: noopLogger,
  });
  const securityApi = await memorySecurityApi({ basePath: "/sec-api" });
  const app = new BunHttpAdapter(0, { logger: noopLogger });
  app.use(jobsApi.basePath, jobsApi.router);
  app.use(securityApi.basePath, securityApi.router);

  /** One UI at `path` with `language`'s options. */
  const serve = (
    ui: LocaleUi,
    path: string,
    language: Record<string, unknown>,
  ) => {
    const common = {
      basePath: path,
      dev: true,
      logger: noopLogger,
      ...language,
    };
    const server =
      ui === "jobs"
        ? createJobsUi({ api: jobsApi, ...common }, { entry: JOBS_ENTRY })
        : ui === "security"
          ? createSecurityUi(
              { api: securityApi, ...common },
              { entry: SECURITY_ENTRY },
            )
          : createDocsUi(
              { document: () => DOCUMENT, ...common },
              { entry: DOCS_ENTRY },
            );
    app.use(server.basePath, server.router);
    return server;
  };

  let mounted: ReturnType<typeof createJobsUi> | undefined;
  for (const ui of LOCALE_UIS) {
    for (const [suffix, locale] of Object.entries(FIXED)) {
      serve(ui, `/${ui}-${suffix}`, {
        locale,
        locales: ["en", locale],
        ...(locale === "ar" ? { messages: { ar: ARABIC } } : {}),
      });
    }
    const auto = serve(ui, `/${ui}`, {
      locales: ["en", "fr", "en-XA", "ar-XB"],
      messages: { fr: FRENCH[ui] },
    });
    if (ui === "jobs") mounted = auto as ReturnType<typeof createJobsUi>;
  }
  serve("jobs", "/jobs-en", { locale: "en", locales: ["en"] });
  serve("jobs", "/jobs-fr", {
    locale: "fr",
    locales: ["en", "fr"],
    messages: { fr: FRENCH.jobs },
  });

  const tags = await jobsUiMountTags(mounted!);
  const mountOptions = {
    ...mounted!.config,
    basePath: "/host-jobs",
    locale: "en-XA",
  };
  const handler: RouterHandler = (_req, res) => {
    const nonce = crypto.randomUUID().replaceAll("-", "");
    res.status(200);
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader(
      "Content-Security-Policy",
      `default-src 'self'; script-src 'self' 'nonce-${nonce}'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'`,
    );
    res.send(hostPage(nonce, tags, mountOptions));
  };
  app.get("/host-jobs", handler);
  app.get("/host-jobs/*", handler);
  jobsApi.websocket?.attach(app);
  const server = await app.listen(0);
  return {
    origin: `http://127.0.0.1:${server.port}`,
    close: async () => {
      await app.close();
      await jobsApi.close();
      await jobs.close();
      securityApi.live.close();
      securityApi.close();
    },
  };
}
