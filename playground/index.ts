/**
 * The bunnery playground: @bunnery/jobs, its management API and the @bunnery/ui jobs
 * app on one BunHttpAdapter, with a live simulation behind them, for trying
 * things by hand and seeing how they look.
 *
 * ```bash
 * bun playground/index.ts                         # http://localhost:4000/jobs
 * PORT=3000 bun playground/index.ts               # another port
 * PLAYGROUND_DRIVER=sqlite bun playground/index.ts   # survives a restart
 * PLAYGROUND_DRIVER=memory bun playground/index.ts   # no disk, no summoning
 * PLAYGROUND_INTERVAL_MS=0 bun playground/index.ts   # seed only, then quiet
 * PLAYGROUND_SHARED_UNIT=mailer bun playground/index.ts  # uploads unit's controller on the mailer
 * PLAYGROUND_LIVE_BUS=redis://127.0.0.1:6379/12 bun playground/index.ts  # live invalidation across playgrounds
 * cd playground && bun run dev                    # restart on file changes
 * ```
 *
 * See README.md for what is where. The jobs API, the jobs UI, the docs
 * viewers and the security demo are closed until you sign in
 * (`/playground/sign-in`: the seeded operators' password and a TOTP code,
 * their `otpauth://` URIs in the banner): `admin` may do everything, the
 * opt-ins (`Add job`, `Edit`) included, so it must never be exposed beyond
 * your machine. It listens on 127.0.0.1 only.
 */
import "reflect-metadata";
import { join } from "node:path";
import process from "node:process";
import {
  BunHttpAdapter,
  createLogger,
  defineRoutes,
  getPort,
  listRoutes,
  noopLogger,
  throttle,
  toJsonSchema,
  useClassDtos,
  validate,
} from "@bunnery/common";
import { docsRouter, generateAsyncApi } from "@bunnery/common/lib/docs";
import { plainToInstance } from "class-transformer";
import {
  IsInt,
  IsString,
  Min,
  validate as classValidate,
} from "class-validator";
import { targetConstructorToSchema } from "class-validator-jsonschema";
import {
  BunJobs,
  createDriver,
  createJobsApi,
  JOBS_API_ACTIONS,
} from "@bunnery/jobs";
import { jobsUi } from "@bunnery/ui/jobs";
import { docsUi } from "@bunnery/ui/docs";
import { EMBED_BASE, mountEmbedDemo } from "./embed";
import { playgroundI18n } from "./i18n";
import { playgroundLayout } from "./layout";
import { playgroundTheme } from "./theme";
import {
  isCrossProcess,
  playgroundBackend,
  playgroundDriver,
  removeTempData,
} from "./backend";
import { mountCacheDemo } from "./cache";
import { mountChatChannel } from "./chat";
import {
  AUTH_BASE,
  createPlaygroundAuth,
  OPERATOR_PASSWORD,
  OPERATORS,
  STEP_UP_MAX_AGE,
} from "./auth";
import { playgroundOpenApi } from "./docs";
import { mountEncryptionDemo } from "./encryption";
import { ENCRYPTION_BASE } from "./encryption-contract";
import { startMailer } from "./mailer";
import { startFlows } from "./flows";
import { startRunners } from "./runners";
import {
  mountSignIn,
  playgroundUnauthorized,
  SIGN_IN_PATH,
  SIGN_OUT_PATH,
} from "./sign-in";
import { startSimulation } from "./simulation";
import { createSummoning } from "./summoning";
import { CLIENT_BASE, mountTypedClientDemo } from "./typed-client";
import {
  IDLE_POLICY,
  mountSecurityDemo,
  SECURITY_API_BASE,
  SECURITY_DEMO_BASE,
} from "./security";

/**
 * The port to listen on (`PORT`, default 4000; `PORT=0` picks a free one
 * before listening).
 */
const port = Number(process.env.PORT ?? 4000) || (await getPort());
/** How often the simulation adds a job (`PLAYGROUND_INTERVAL_MS`, default 2000; 0 = never). */
const intervalMs = Number(process.env.PLAYGROUND_INTERVAL_MS ?? 2_000);

// A `temp` database, or a units log, a killed playground left behind.
removeTempData("stale");

/**
 * The one driver both contexts share. It is an instance, not a config: with
 * `memory` each context would otherwise build its own `Map`s and the two
 * services would not see each other's queues.
 */
const driver = createDriver(playgroundDriver());

// Summoning (`summoning.ts`): its `localCompute()` instances, and the summon
// groups and records naming them, exist before the context, whose `summon`
// option they are.
const summoning = await createSummoning({
  // What a summoned worker process opens: the same backend, as a config.
  driver: isCrossProcess() ? playgroundDriver() : undefined,
});

const jobs = new BunJobs({
  namespace: "playground",
  // Names this process in the worker inventory and in every worker's stable
  // key, so the Workers page groups by it: `api.emails`, `api.reports`, …
  service: "api",
  driver,
  // Every queue, worker and runner publishes its events, so the UI goes live.
  publishEvents: true,
  // Groups and records: every summoned queue, by `localCompute()` units.
  summon: summoning.summon,
  logger: noopLogger,
});

const simulation = await startSimulation(jobs, { intervalMs });
// A second service on the same backend, so the Workers page has two to group.
// With `PLAYGROUND_SHARED_UNIT=mailer` it also hosts the uploads shared
// unit's controller, which the API on this context then reads from storage.
const mailer = await startMailer({
  namespace: "playground",
  driver,
  logger: noopLogger,
  summon: summoning.mailerSummon,
});
const { stop: stopRunners } = await startRunners(jobs);
// A third service: the schema-checked digest flow (flows.ts), the only
// registry worker in the namespace.
const flows = await startFlows({
  namespace: "playground",
  driver,
  logger: noopLogger,
});

// better-auth through @bunnery/auth (auth.ts): the operators who may use the jobs
// API, the jobs UI and the docs viewers, by role. Mounted at /api/auth below.
const playgroundAuth = createPlaygroundAuth({
  origin: `http://localhost:${port}`,
});
await playgroundAuth.seed();

const api = createJobsApi({
  jobs,
  basePath: "/jobs-api",
  // Closed by default (auth.ts): 401 signed out; `admin` may do everything,
  // `viewer` only read; any other signed-in user gets 403.
  authorize: playgroundAuth.jobsApiAuthorize,
  // Every action, the opt-in `jobs.add` and `jobs.update` included.
  actions: [...JOBS_API_ACTIONS],
  // `Add job` accepts any name.
  addableNames: "any",
  // The runner Trigger… dialog may pass arguments (see handlers/work.ts).
  runnerTriggerArgs: true,
  // The UI reads this from `api.info` and sends it on every mutation.
  csrf: { header: "x-bun-jobs-csrf" },
  // Failure panels show stack traces, and a worker's Target card shows the
  // processor file it runs (see targets.ts). Both are paths a real host may
  // prefer to keep to itself; the playground's are in this repo anyway.
  serialize: { exposeStacks: true, exposeProcessorFiles: true },
  // Queue state straight from the backend, so Pause shows at once.
  limits: { queueCacheMs: 0 },
  logger: noopLogger,
});
/** `PLAYGROUND_THEME`'s preset (theme.ts), for every UI below; unset, the built-in palette. */
const theme = playgroundTheme();
/** `PLAYGROUND_LAYOUT`'s layout (layout.ts), for every UI below; unset, the default. */
const layout = playgroundLayout();
/** `PLAYGROUND_I18N`'s languages (i18n.ts), for the jobs and security UIs; `off`, English alone. */
const i18n = playgroundI18n();
/** The UIs' logger: silent, except a theme's contrast warnings. */
const uiLogger =
  theme === undefined ? noopLogger : createLogger({ level: "warn" });

const ui = jobsUi({
  api,
  title: "bunnery playground",
  logger: uiLogger,
  ...(theme === undefined ? {} : { theme }),
  ...(layout === undefined ? {} : { layout }),
  ...(i18n === undefined ? {} : { i18n }),
  // Always build the app from the source on disk. Unset, `jobsUi()` prefers a
  // prebuilt `dist/` whenever one exists — and packing the package (`prepack`,
  // which the consumer check runs) leaves one behind, so the playground then
  // served a stale snapshot and hid every UI change made after it.
  dev: true,
  // Signed out, the page is a 401 for the shell and the API: unauthorized
  // sends the browser to /playground/sign-in instead (sign-in.ts), with
  // returnTo, from the shell (a 303) and from the app (its first refused read).
  authorize: playgroundAuth.uiAuthorize,
  unauthorized: playgroundUnauthorized,
});

const app = new BunHttpAdapter();
/**
 * The whole-app OpenAPI document every docs mount below serves (docs.ts): the
 * routes it documents, in sections and subsections (`tagGroups`, the
 * document's `x-tagGroups`), the jobs API's operations under its own tags.
 */
const openApiDocument = () => playgroundOpenApi(app, api).document;
// The summoned units' control page (`/playground/compute`) goes on this adapter.
summoning.mount(app);
// The @bunnery/cache lab (`/playground/cache`, cache.ts): routes behind
// cacheResponse() showing X-Cache, invalidation by path and tag, live stats,
// and one cache switchable between drivers, compression and an L1 tier; plus
// PR-C1's cached report (`/playground/cache/report`).
const cacheDemo = await mountCacheDemo(app);
// The encryption page (`/playground/encryption`, encryption.ts): a message or a
// file sent in plain text and encrypted, on a request and on a WebSocket
// channel, with what travelled beside what the server read.
const encryptionDemo = await mountEncryptionDemo(app);
// The typed client (`/playground/client`, typed-client.ts): @bunnery/client
// against a small API with its generated route map, live typed calls,
// validation and the query layer, and a devTypes() endpoint for
// `bun-client watch`.
const typedClient = await mountTypedClientDemo(app);
// The security demo (security.ts, @bunnery/security PR-X2): a real control plane
// at /security-api, the security UI at /security, three demo services whose
// engines run behind agents, and an attacker loop keeping every screen moving.
const securityDemo = await mountSecurityDemo(app, {
  intervalMs: Number(process.env.PLAYGROUND_SECURITY_INTERVAL_MS ?? 1_000),
  dataDir: join(import.meta.dir, ".data", `security-${process.pid}`),
  ...(theme === undefined ? {} : { theme }),
  ...(layout === undefined ? {} : { layout }),
  ...(i18n === undefined ? {} : { i18n }),
  logger: uiLogger,
  // Closed by default: the playground's operators, signed in with a TOTP
  // code, and sessionStepUp for its guarded changes, confirmed on the UI's
  // step-up page over @bunnery/auth's stepUpHandler (security.ts).
  auth: playgroundAuth,
});
// The validated chat channel (bun-validate V8, chat.ts): one `ws()` call —
// `app.ws(chat.path, chat.checks(), chat.handler(…), chat.options(…))` — at
// `/playground/chat/:room`.
mountChatChannel(app);
// better-auth's routes at /api/auth (auth.ts), and the sign-in page for
// unauthorized: /playground/sign-in, /playground/sign-out (sign-in.ts).
playgroundAuth.mount(app);
mountSignIn(app, ui.basePath, playgroundAuth);
// A throttled route (@bunnery/common's throttle()): five requests per 30 s per
// client, with the IETF RateLimit headers, then a 429 with Retry-After.
app
  .get(
    "/playground/throttle",
    throttle({ limit: 5, window: "30s", headers: "ietf" }),
    (_req, res) => res.json({ ok: true, at: new Date().toISOString() }),
  )
  .describe({ hidden: true });
app.use(api.basePath, api.router);
app.use(ui.basePath, ui.router);
app
  .get("/", (_req, res) => res.redirect(ui.basePath))
  .describe({
    hidden: true,
  });
// The playground's own small route group, declared through defineRoutes
// (AD (a2)): the property names are the routes' operationIds in the document
// below, with no `operationId` annotation (a `.describe()` adds the summary
// and the tag). Mounted as an ordinary sub-router.
//
// AD (b2): one DTO-validated endpoint. The class-validator /
// class-transformer surface is injected, never imported by @bunnery/common;
// `useClassDtos` runs once here, before the validator is built, and the
// `toJsonSchema` injection is what the OpenAPI document reads for the DTO.
useClassDtos(
  { plainToInstance, validate: classValidate },
  { toJsonSchema: (cls) => targetConstructorToSchema(cls) },
);

/** The `/playground/dto-search` query: every wire value arrives as a string. */
class DtoSearchQuery {
  @IsInt()
  @Min(1)
  page!: number;

  @IsString()
  q!: string;
}

const playgroundRoutes = defineRoutes("/playground", (r) => ({
  // A class DTO on `query` (AD (b2)): "42" arrives as the number 42 on a
  // SearchQuery instance (implicit conversion), a failing query answers 400
  // with the issues, and the route documents itself in openapi.json.
  dtoSearch: r
    .get(
      "/dto-search",
      validate({ query: DtoSearchQuery }, { onFailure: "respond" }),
      (req, res) => {
        res.json({
          page: req.query.page,
          q: req.query.q,
          instance: req.query instanceof DtoSearchQuery,
        });
      },
    )
    .describe({
      summary: "Search with a class-validator DTO on the query",
      tags: ["Class DTOs"],
    }),
  // The route model (bun-validate V12): every route on this adapter with the
  // contract it runs under — the jobs API's routes carry theirs (V4). Each
  // row's schema is shown converted to JSON Schema (AD (b)'s toJsonSchema —
  // the jobs API's `s` schemas carry `~standard.jsonSchema`, so they convert
  // on the primary path): requests with `input`, responses with `input` too,
  // except under `responseOutput: "parsed"` (then `output`). A row whose
  // schema converts to nothing gets `{}` and a warning, never an error.
  routes: r
    .get("/routes", (_req, res) => {
      res.json({
        routes: listRoutes(app).map((route) => ({
          ...route,
          contract:
            route.contract &&
            route.contract.entries.map(({ schema, ...row }) => ({
              ...row,
              jsonSchema:
                schema == null
                  ? null
                  : toJsonSchema(schema, {
                      direction:
                        row.side === "outbound" &&
                        route.responseOutput === "parsed"
                          ? "output"
                          : "input",
                    }),
            })),
        })),
      });
    })
    .describe({ hidden: true }),
  // The OpenAPI document (AD (a)'s generateOpenApi) for everything mounted on
  // this adapter — the jobs API's routes document themselves from their
  // contracts; what cannot be expressed (a wildcard, an `all()` route) is a
  // warning, never an error.
  openapi: r
    .get("/openapi.json", (_req, res) => {
      const { document, warnings } = playgroundOpenApi(app, api);
      res.json({ document, warnings });
    })
    .describe({ hidden: true }),
}));
app.use(playgroundRoutes.mount, playgroundRoutes.router);
// The same document served by AD (c)'s docsRouter, with a viewer page: the
// thunk re-generates per request, so it is always the adapter as it is now;
// every docs route is `hidden`, so it never documents itself. The playground's
// auth is the API's `authorize: () => true` — everything is allowed — so the
// docs' authorizer does the same (a real host would decide from a session).
// Redoc rather than the Scalar default, to show a named viewer.
// The AsyncAPI half (AD (e)): the chat channel documents itself — the
// upgrade's room param, the frames in their envelope, the `say`→`said` reply,
// the implicit error frame.
app.use(
  "/playground/docs",
  docsRouter({
    openapi: () => openApiDocument(),
    asyncapi: () =>
      generateAsyncApi(app, {
        title: "bunnery playground (events)",
        version: "1.0.0",
      }).document,
    viewer: { openapi: "redoc", asyncapi: "asyncapi" },
    authorize: (_req, _res, next) => next(),
  }),
);
// The same two documents in the self-hosted viewer (AD (f) F1): docsUi()
// bundles its own React app (nothing from a CDN, a strict self-only CSP),
// serving each thunk's document itself at <basePath>/document.json. `dev`
// rebuilds from the source on disk, for the same reason the jobs UI's does.
// Both are authorized as the jobs UI is (auth.ts): signed out, a page answers
// a 303 to /playground/sign-in, and a refused document read in an open viewer
// sends the browser there too.
const apiDocs = docsUi({
  document: openApiDocument,
  basePath: "/playground/api-docs",
  logger: uiLogger,
  ...(theme === undefined ? {} : { theme }),
  ...(layout === undefined ? {} : { layout }),
  dev: true,
  authorize: playgroundAuth.uiAuthorize,
  unauthorized: playgroundUnauthorized,
});
const wsDocs = docsUi({
  document: () =>
    generateAsyncApi(app, {
      title: "bunnery playground (events)",
      version: "1.0.0",
    }).document,
  basePath: "/playground/ws-docs",
  title: "bunnery playground (events)",
  logger: uiLogger,
  ...(theme === undefined ? {} : { theme }),
  ...(layout === undefined ? {} : { layout }),
  dev: true,
  authorize: playgroundAuth.uiAuthorize,
  unauthorized: playgroundUnauthorized,
});
app.use(apiDocs.basePath, apiDocs.router);
app.use(wsDocs.basePath, wsDocs.router);
/** The self-hosted pages' pass-through: the same theme and layout as the UIs above. */
const selfHostedOptions = {
  ...(theme === undefined ? {} : { theme }),
  ...(layout === undefined ? {} : { layout }),
};
// The same two documents once more, as docsRouter's "self-hosted" viewer
// (AD (f) F2): the package's bundle served from this origin by @bunnery/common —
// no separate docsUi() mount, the viewer is one `viewer` name away from the
// CDN pages above.
app.use(
  "/playground/self-hosted-docs",
  docsRouter({
    openapi: () => openApiDocument(),
    asyncapi: () =>
      generateAsyncApi(app, {
        title: "bunnery playground (events)",
        version: "1.0.0",
      }).document,
    viewer: {
      openapi: { name: "self-hosted", ...selfHostedOptions },
      asyncapi: { name: "self-hosted", ...selfHostedOptions },
    },
    authorize: (_req, _res, next) => next(),
  }),
);
// The host-shell demo (embed.ts, @bunnery/ui EM-4): a page of its own mounting the
// jobs UI, the security UI and the docs viewer in its content area.
mountEmbedDemo(app, { jobs: ui, security: securityDemo.ui, docs: apiDocs });
// The live-events socket, on the same port: `/meta` names its path.
api.websocket?.attach(app);

const server = await app.listen(port, "127.0.0.1");
const origin = `http://localhost:${server.port}`;
// The bursts of jobs for the summoned queues; and the control page's view of
// every queue's summon status, `GET /summon` read over loopback, so after
// `listen` (the URL needs the port). A GET needs no CSRF header.
await summoning.start(jobs, {
  summonList: `${origin}${api.basePath}/summon`,
  // The API is closed: the board reads as the internal operator (auth.ts),
  // whose session never leaves this process.
  summonHeaders: () => playgroundAuth.internalHeaders(),
});
securityDemo.start();

console.log(`
bunnery playground (${playgroundBackend()} driver)

  UI            ${origin}${ui.basePath}
  Queues        ${origin}${ui.basePath}/queues
  Workers       ${origin}${ui.basePath}/workers
  Runners       ${origin}${ui.basePath}/runners
  Events        ${origin}${ui.basePath}/events
  API docs      ${origin}${ui.basePath}/docs
  Providers     ${origin}${ui.basePath}/providers
  Summoning     ${origin}${ui.basePath}/queues/renders, …/obinna-queue, …/ledger${isCrossProcess() ? "" : "   (off: the memory driver cannot summon)"}
  Shared unit   ${origin}${ui.basePath}/queues/ingest (uploads: ingest, captions, search-index; controller on the ${summoning.sharedUnitHost === "mailer" ? "mailer context, so this API shows it read-only" : "main context"})
  Units/faults  ${origin}${summoning.basePath}
  API           ${origin}${api.basePath}/meta
  Sign in       ${origin}${SIGN_IN_PATH}  (better-auth at ${origin}${AUTH_BASE}; the jobs UI, its API, the docs viewers and the security demo need a session; password, then a TOTP code)
${OPERATORS.map((operator) => `                ${operator.email}  password ${OPERATOR_PASSWORD}  (${operator.role}: ${operator.role === "admin" ? "everything" : "read-only"})\n                  TOTP (scan in an authenticator app; new each start): ${playgroundAuth.totpUri(operator.email)}`).join("\n")}
  Sign out      ${origin}${SIGN_OUT_PATH}  (unauthorized: the UI then sends you to /playground/sign-in?returnTo=…; ${SIGN_OUT_PATH}?stay=1 to sign out from another tab, then click anything in the UI)
  API reference ${origin}/playground/docs  (docsRouter: the adapter's live OpenAPI document + a Redoc page; the chat channel's AsyncAPI document at /playground/docs/asyncapi.json, its viewer at /playground/docs/asyncapi)
  Self-hosted  ${origin}/playground/api-docs  (bun-ui/docs: the same OpenAPI document, bundled viewer, no CDN)  ·  events: ${origin}/playground/ws-docs
  docsRouter SH ${origin}/playground/self-hosted-docs  (docsRouter's "self-hosted" viewer: the package's bundle served by bun-common)  ·  events: ${origin}/playground/self-hosted-docs/asyncapi
  Class DTO     ${origin}/playground/dto-search?q=bun&page=42  (a class-validator DTO on query — try page=0)
  Cache lab     ${origin}/playground/cache  (bun-cache: cached routes with X-Cache HIT/MISS/STALE/BYPASS/UNCACHEABLE, Age and timing, SWR and stale-if-error, invalidation by path and tag, live stats; switch driver, compression, L1)
  Cache report  ${origin}/playground/cache/report  (PR-C1's getOrSet demo: a 250 ms report, cached 10 s + 30 s stale — fire ten at once, one build)
  Typed client  ${origin}${CLIENT_BASE}  (bun-client: the generated route map beside its OpenAPI document, live typed calls, validation, the query layer; devTypes() for bun-client watch${typedClient.dev.token === undefined ? " — off under NODE_ENV=production" : ""})
  Encryption    ${origin}${ENCRYPTION_BASE}  (@bunnery/encryption: a message, a file or a channel message sent in plain text and encrypted, with what travelled beside what the server read; its keys are new each start)
  Throttle      ${origin}/playground/throttle  (throttle(): 5 requests per 30 s, RateLimit headers, then a 429 with Retry-After — try curl -i in a loop)
  Security      ${origin}${securityDemo.uiBase}  (@bunnery/security: the control plane's UI over three demo services and their agents, its operators the users above, a change asking to step up within ${String(STEP_UP_MAX_AGE)} (password and code) on the UI's step-up page, in a popup; idle for ${IDLE_POLICY.timeout}, it warns ${IDLE_POLICY.warnBefore} before and locks until your password opens it; the attacker loop's figures and the alert emails at ${origin}${SECURITY_DEMO_BASE}; the API at ${origin}${SECURITY_API_BASE}/meta)
  Host shell    ${origin}${EMBED_BASE}  (bun-ui's mount functions: the jobs UI, the security UI and the docs viewer in a page of its own, its menu built from their sections; pick the shell, switch the theme, unmount and mount again)
  Chat channel  ws://localhost:${server.port}/playground/chat/lobby?name=ada  (V8's defineChannel: {"type":"say","data":{"text":"hi"}}; a bad room is a 400)

  A job is added every ${intervalMs > 0 ? `${intervalMs} ms` : "— never (PLAYGROUND_INTERVAL_MS=0)"}. Ctrl+C to stop.
`);

let stopping = false;
/**
 * Stops everything cleanly, once. Whatever fails on the way, the `finally`
 * still removes this run's own files (the `temp` database, the units log) and
 * exits; the units and the cgroup are `summoning.stop()`'s, first of all.
 */
async function shutdown(): Promise<void> {
  if (stopping) {
    return;
  }
  stopping = true;
  console.log("\nstopping…");
  let code = 0;
  try {
    // First, every summoned worker process, awaited to its exit: the units
    // are what must not outlive the playground, and they need the backend
    // open until they have closed their workers.
    const units = await summoning.stop();
    console.log(
      `waited for ${units} summoned unit${units === 1 ? "" : "s"} to exit`,
    );
    await simulation.stop();
    await securityDemo.stop();
    await mailer.stop();
    await flows.stop();
    await stopRunners();
    // Closes the cache and removes the data its current driver holds (the
    // drivers switched away from were cleaned at the switch).
    await cacheDemo.stop();
    // Closes the API's cache and the dev endpoint, removing its token file.
    await typedClient.stop();
    await encryptionDemo.stop();
    await playgroundAuth.stop();
    await api.close();
    await app.close();
    await jobs.close();
  } catch (error) {
    code = 1;
    console.error("playground: stopping failed:", error);
  } finally {
    removeTempData("mine");
    process.exit(code);
  }
}
// SIGHUP too (a closed terminal): `localCompute()`'s guard listens for it,
// and as that signal's only listener it would stop the units and re-raise
// it, ending the process without this shutdown. Every unit is killed on
// `exit` by the guard as well, however the process ends (short of SIGKILL).
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.on(signal, () => void shutdown());
}
