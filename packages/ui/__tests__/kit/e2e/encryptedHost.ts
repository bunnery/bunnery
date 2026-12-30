/**
 * A host application whose consoles' APIs are encrypted, for
 * `encryptedMount.e2e.test.ts` and for a look in a browser
 * (`bun __tests__/kit/e2e/encryptedHost.ts` serves it on 127.0.0.1 and
 * prints its pages).
 *
 * `createJobsApi()` and `createSecurityApi()` each sit behind
 * `encryptedRoute()` of `@bunnery/encryption/http`, with one key pair. The
 * page at `/host/<ui>/<mode>/` mounts the console (`mountJobsUi`,
 * `mountSecurityUi`, from the module `jobsUi()` and `securityUi()` serve) with:
 *
 * - `encrypted`: `encryptor`, what `createEncryptor()` returns for the
 *   server's public key, from a browser bundle of `@bunnery/encryption`
 *   served at `/enc/` (split, so the part the encryptor loads for the
 *   console is a chunk of its own, fetched at the first request);
 * - `both`: `encryptor` and a `fetch` of the host's, which records what it
 *   is given and sends it on;
 * - `plain`: neither, which the servers refuse.
 *
 * The page records every request the page's `fetch` sends and its answer on
 * `window.__rec`: the address, the method, the content type, whether the
 * encryption's header is there, the body and the reply as text (a live
 * stream's reply is not read), and the status; a request whose `fetch`
 * rejected, the error's name, or the abort's reason as text (`failed`), and
 * whether the page aborted it (`cancelled`), as a console does to a screen's
 * reads when it is left and @bunnery/client's SSE `close()` does to a live
 * stream it replaces (with a reason of its own, not an `AbortError`). It
 * records every WebSocket
 * the page opens on `window.__rec.sockets` too: the address, the
 * subprotocols, each message sent and received as it was on the wire (text,
 * or bytes read as text), and the close code.
 *
 * The jobs API's live-events socket is encrypted (`websocket.encryption`),
 * and attached before `encryptedRoute()`, which would refuse its upgrade.
 *
 * The consoles' own pages are served twice: at `/ui/<ui>/` as they are, and
 * at `/served/<ui>/` with `encryption: { publicKeys }`, the served page's
 * own encryption. What reaches each API before `encryptedRoute()` is
 * recorded on {@link EncryptedHost.seen}, since a served page takes no
 * script of the host's.
 *
 * A second jobs API, at `/aud-jobs-api`, sits behind a decryptor that
 * checks the audience {@link AUDIENCE}. Its console is served at
 * `/served-aud/jobs/` with `encryption: { publicKeys, audience }`, and at
 * `/served-noaud/jobs/` without the audience, which that decryptor refuses.
 *
 * The sign-in pages: a real better-auth (e-mail and password, its
 * `twoFactor` plugin) on the memory adapter, mounted with `mountAuth` behind
 * `encryptedRoute()` (its `before`), and `authUi()` served at
 * `/served/auth/` with `encryption` and at `/ui/auth/` without it. Every
 * request better-auth was sent is recorded on {@link EncryptedHost.authWire}
 * as it arrived, its body as text, with its answer as it left (after
 * `encryptedRoute()` sealed it). A signed-in page lands on `/landed`.
 *
 * The docs viewer, over a ledger API at `/ledger` whose `/ledger/sealed/*`
 * routes sit behind `encryptedRoute()` and whose `/ledger/plain/*` ones do
 * not, documented by `generateOpenApi()`, which marks the sealed operations
 * (`getSealedEntries`) with `x-bunnery-encryption` and not the plain ones
 * (`getPlainEntries`). Its document is served under the sealed part. The
 * viewer is served at `/served/docs/` with `encryption` (the document from
 * its URL, encrypted), at `/ui/docs/` without it, at `/served-thunk/docs/`
 * with `encryption` and the document from a thunk, which its own router
 * serves plain, and at `/served-unmarked/docs/` from a thunk whose document
 * has the marks taken out. What the ledger is sent is recorded on
 * {@link EncryptedHost.seen}.
 */
import type { RouterHandler } from "@bunnery/common";
import type { JobsUi } from "../../../lib/jobs/types";
import type { SecurityUi } from "../../../lib/security/types";
import { mountAuth } from "@bunnery/auth";
import {
  BunHttpAdapter,
  BunRouter,
  getPort,
  noopLogger,
} from "@bunnery/common";
import { generateOpenApi } from "@bunnery/common/lib/docs";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { twoFactor } from "better-auth/plugins";
import type { AuthUi } from "../../../lib/auth/types";
import type { DocsUi } from "../../../lib/docs/types";
import { createAuthUi } from "../../../lib/auth/authUi";
import { createDocsUi } from "../../../lib/docs/docsUi";
import {
  createDecryptor,
  generateEncryptionKeys,
} from "@bunnery/encryption/server";
import { encryptedRoute } from "@bunnery/encryption/http";
import { BunJobs, createJobsApi, MemoryDriver } from "@bunnery/jobs";
import { DEFAULT_ENTRY as JOBS_ENTRY } from "../../../lib/jobs/assets";
import { createJobsUi, jobsUiMountTags } from "../../../lib/jobs/jobsUi";
import { DEFAULT_ENTRY as SECURITY_ENTRY } from "../../../lib/security/assets";
import {
  createSecurityUi,
  securityUiMountTags,
} from "../../../lib/security/securityUi";
import { memorySecurityApi } from "../../security/server/helpers";

/** The consoles the host mounts. */
export const ENCRYPTED_UIS = ["jobs", "security"] as const;

/** How a page mounts its console. */
export const ENCRYPTED_MODES = ["encrypted", "both", "plain"] as const;

/** The audience the second jobs API's decryptor checks. */
export const AUDIENCE = "acme-admin-console";

/** A queue whose name the console shows, and which must cross the wire only encrypted. */
export const MARKER = "payroll-marker-7f3a";

/** A running host. */
export interface EncryptedHost {
  /** `http://127.0.0.1:<port>`. */
  readonly origin: string;
  /** The consoles' own servers. */
  readonly uis: { jobs: JobsUi; security: SecurityUi };
  /** What each API was sent, in order, as it arrived (before `encryptedRoute()` opened it). */
  readonly seen: SeenRequest[];
  /** The jobs console's context: add a job to make a live event. */
  readonly jobs: BunJobs;
  /** The sign-in pages: `served` with `encryption`, `plain` without. */
  readonly auth: { served: AuthUi; plain: AuthUi };
  /** The docs viewers: from a URL with `encryption`, the same without, from a thunk with it, and from a thunk without the marks. */
  readonly docs: {
    served: DocsUi;
    plain: DocsUi;
    thunk: DocsUi;
    unmarked: DocsUi;
  };
  /** Every request better-auth was sent, in order, as it crossed the wire both ways. */
  readonly authWire: WireExchange[];
  /** Stops it. */
  readonly close: () => Promise<void>;
}

/** One request an API was sent, as it arrived. */
export interface SeenRequest {
  /** The path, with its query. */
  url: string;
  /** The method. */
  method: string;
  /** Its content type. */
  type: string | null;
  /** Whether it carries its message in the encryption's header. */
  sealedHeader: boolean;
}

/** One request and its answer, as they crossed the wire. */
export interface WireExchange {
  /** The path, with its query. */
  url: string;
  /** The method. */
  method: string;
  /** Its content type. */
  type: string | null;
  /** Whether it carries its message in the encryption's header. */
  sealedHeader: boolean;
  /** The body as it arrived, as text. */
  body: string;
  /** The answer's status; `null` until it left. */
  status: number | null;
  /** The answer's content type. */
  replyType: string | null;
  /** The answer's body as it left, as text; `null` until it is read. */
  reply: string | null;
}

/** The page's script: the recorder and the mount (see the module's description). */
const HOST_SCRIPT = `
const cfg = JSON.parse(document.getElementById("host-config").textContent);
const rec = (window.__rec = { requests: [], hostFetch: [], ready: false, error: null });
const nativeFetch = window.fetch.bind(window);
const text = (bytes) => new TextDecoder().decode(bytes);
rec.sockets = [];
const wire = (data) =>
  typeof data === "string"
    ? { binary: false, text: data }
    : { binary: true, text: data instanceof Blob ? "" : text(data instanceof ArrayBuffer ? new Uint8Array(data) : data) };
const NativeWebSocket = window.WebSocket;
window.WebSocket = class extends NativeWebSocket {
  constructor(url, protocols) {
    super(url, protocols);
    const entry = { url: String(url), protocols: [].concat(protocols ?? []), sent: [], received: [], close: null };
    rec.sockets.push(entry);
    this.__entry = entry;
    this.addEventListener("message", (event) => entry.received.push(wire(event.data)));
    this.addEventListener("close", (event) => { entry.close = event.code; });
  }
  send(data) {
    this.__entry.sent.push(wire(data));
    super.send(data);
  }
};
window.fetch = async (input, init) => {
  const request = new Request(input, init);
  const entry = {
    url: request.url,
    method: request.method,
    type: request.headers.get("content-type"),
    sealedHeader: request.headers.has("x-bunnery-encryption"),
    body: "",
    status: null,
    replyType: null,
    reply: null,
    failed: null,
    cancelled: false,
  };
  rec.requests.push(entry);
  if (request.method !== "GET" && request.method !== "HEAD") entry.body = text(await request.clone().arrayBuffer());
  let response;
  try {
    response = await nativeFetch(request);
  } catch (error) {
    entry.failed = error?.name ?? String(error);
    entry.cancelled = request.signal.aborted;
    throw error;
  }
  entry.status = response.status;
  entry.replyType = response.headers.get("content-type");
  if (!new URL(request.url).pathname.endsWith("/live")) {
    response.clone().arrayBuffer().then((bytes) => { entry.reply = text(bytes); }, () => { entry.reply = ""; });
  }
  return response;
};
try {
  const { createEncryptor } = await import("/enc/index.js");
  const module = await import(cfg.module);
  const options = { ...cfg.options, basePath: cfg.basePath };
  if (cfg.mode !== "plain") options.encryptor = createEncryptor({ publicKeys: cfg.publicKey });
  if (cfg.mode === "both") {
    options.fetch = (input, init) => {
      const headers = init.headers ?? {};
      rec.hostFetch.push({
        url: input,
        type: headers["content-type"] ?? null,
        sealedHeader: "x-bunnery-encryption" in headers,
        body: init.body instanceof Uint8Array ? text(init.body) : init.body ?? "",
      });
      return window.fetch(input, init);
    };
  }
  window.__ui = module[cfg.fn](document.getElementById("content"), options);
  rec.ready = true;
} catch (error) {
  rec.error = String(error);
}
`;

/** Bundles `@bunnery/encryption`'s browser entry, split, as an app's build would. */
async function encryptionBundle(): Promise<Map<string, string>> {
  const result = await Bun.build({
    entrypoints: [Bun.resolveSync("@bunnery/encryption", import.meta.dir)],
    target: "browser",
    format: "esm",
    splitting: true,
    minify: true,
    naming: { entry: "index.js", chunk: "chunk-[hash].js" },
  });
  if (!result.success) throw new AggregateError(result.logs, "bundle failed");
  const files = new Map<string, string>();
  for (const output of result.outputs) {
    files.set(output.path.split("/").at(-1)!, await output.text());
  }
  return files;
}

/** Starts the APIs behind `encryptedRoute()`, the consoles' servers at `/ui/<ui>`, and the host's pages. */
export async function startEncryptedHost(): Promise<EncryptedHost> {
  const { privateKey, publicKey } = generateEncryptionKeys();
  // better-auth reads its base URL once, so the port is chosen first.
  const port = await getPort();
  const origin = `http://127.0.0.1:${port}`;
  const decryptor = createDecryptor({ keys: privateKey });
  const jobs = new BunJobs({
    namespace: `ui-encrypted-e2e-${crypto.randomUUID().slice(0, 8)}`,
    driver: new MemoryDriver(),
    logger: noopLogger,
    publishEvents: true,
  });
  await jobs.queue(MARKER).add("pay", { to: "someone" });
  const jobsApi = createJobsApi({
    jobs,
    basePath: "/jobs-api",
    mode: "jobs",
    authorize: () => true,
    logger: noopLogger,
    csrf: { header: "x-jobs-csrf" },
    websocket: { encryption: { decryptor } },
  });
  const securityApi = await memorySecurityApi({ basePath: "/sec-api" });
  const audienceApi = createJobsApi({
    jobs,
    basePath: "/aud-jobs-api",
    mode: "jobs",
    authorize: () => true,
    logger: noopLogger,
    csrf: { header: "x-jobs-csrf" },
  });
  const app = new BunHttpAdapter(0, { logger: noopLogger });
  // First: its upgrade is answered before encryptedRoute() would refuse it.
  jobsApi.websocket!.attach(app);
  const seen: SeenRequest[] = [];
  const record: RouterHandler = (req, _res, next) => {
    seen.push({
      url: req.originalUrl,
      method: req.method,
      type: req.get("content-type") ?? null,
      sealedHeader: req.get("x-bunnery-encryption") !== null,
    });
    next();
  };
  app.use(audienceApi.basePath, record);
  app.use(
    audienceApi.basePath,
    encryptedRoute(createDecryptor({ keys: privateKey, audience: AUDIENCE })),
  );
  app.use(audienceApi.basePath, audienceApi.router);
  for (const api of [jobsApi, securityApi]) {
    app.use(api.basePath, record);
    app.use(api.basePath, encryptedRoute(decryptor));
    app.use(api.basePath, api.router);
  }
  const uis = {
    jobs: createJobsUi(
      { api: jobsApi, basePath: "/ui/jobs", dev: true, logger: noopLogger },
      { entry: JOBS_ENTRY },
    ),
    security: createSecurityUi(
      {
        api: securityApi,
        basePath: "/ui/security",
        dev: true,
        logger: noopLogger,
      },
      { entry: SECURITY_ENTRY },
    ),
  };
  const encryption = { publicKeys: publicKey };
  const served = [
    createJobsUi(
      {
        api: jobsApi,
        basePath: "/served/jobs",
        dev: true,
        logger: noopLogger,
        encryption,
      },
      { entry: JOBS_ENTRY },
    ),
    createSecurityUi(
      {
        api: securityApi,
        basePath: "/served/security",
        dev: true,
        logger: noopLogger,
        encryption,
      },
      { entry: SECURITY_ENTRY },
    ),
  ];
  served.push(
    createJobsUi(
      {
        api: audienceApi,
        basePath: "/served-aud/jobs",
        dev: true,
        logger: noopLogger,
        encryption: { ...encryption, audience: AUDIENCE },
      },
      { entry: JOBS_ENTRY },
    ),
    createJobsUi(
      {
        api: audienceApi,
        basePath: "/served-noaud/jobs",
        dev: true,
        logger: noopLogger,
        encryption,
      },
      { entry: JOBS_ENTRY },
    ),
  );
  for (const ui of [...Object.values(uis), ...served])
    app.use(ui.basePath, ui.router);

  // The sign-in pages, over a better-auth behind encryptedRoute().
  const betterAuthInstance = betterAuth({
    baseURL: origin,
    secret: "e2e-secret-not-a-real-secret-0123456789",
    database: memoryAdapter({
      user: [],
      session: [],
      account: [],
      verification: [],
      twoFactor: [],
    }),
    logger: { disabled: true },
    rateLimit: { enabled: false },
    emailAndPassword: { enabled: true },
    plugins: [twoFactor({ issuer: "Example App" })],
  });
  const authWire: WireExchange[] = [];
  const recordWire: RouterHandler = async (req, res, next) => {
    await req.ready();
    const entry: WireExchange = {
      url: req.originalUrl,
      method: req.method,
      type: req.get("content-type") ?? null,
      sealedHeader: req.get("x-bunnery-encryption") !== null,
      body: await req.webRequest().text(),
      status: null,
      replyType: null,
      reply: null,
    };
    authWire.push(entry);
    // Registered ahead of encryptedRoute()'s, which goes first: this one
    // sees the answer as it leaves, sealed.
    res.addResponseTransform(
      {
        transform: (response) => {
          entry.status = response.status;
          entry.replyType = response.headers.get("content-type");
          if (response.body === null) {
            entry.reply = "";
            return response;
          }
          const [sent, read] = response.body.tee();
          void new Response(read).text().then(
            (text) => {
              entry.reply = text;
            },
            () => {
              entry.reply = "";
            },
          );
          return new Response(sent, response);
        },
      },
      { errors: true },
    );
    next();
  };
  mountAuth(app, betterAuthInstance, {
    warn: false,
    before: [recordWire, encryptedRoute(decryptor)],
  });
  const auth = {
    served: createAuthUi({
      auth: betterAuthInstance,
      basePath: "/served/auth",
      afterSignIn: "/landed",
      dev: true,
      logger: noopLogger,
      encryption,
    }),
    plain: createAuthUi({
      auth: betterAuthInstance,
      basePath: "/ui/auth",
      afterSignIn: "/landed",
      dev: true,
      logger: noopLogger,
    }),
  };
  app.use(auth.served.basePath, auth.served.router);
  app.use(auth.plain.basePath, auth.plain.router);
  app.get("/landed", (_req, res) => {
    res
      .type("html")
      .send(
        `<!doctype html><meta charset="utf-8"><title>Landed</title><main><h1>Landed</h1></main>`,
      );
  });

  // The docs viewer, over the ledger: its sealed part behind
  // encryptedRoute(), its plain part not, the document under the sealed part.
  const ledger = new BunRouter();
  ledger.use(record);
  ledger.use("/sealed", encryptedRoute(decryptor));
  ledger.get("/sealed/entries", (_req, res) => res.json([{ name: MARKER }]));
  ledger.get("/plain/entries", (_req, res) => res.json([{ name: MARKER }]));
  const ledgerDocument = generateOpenApi(ledger, {
    title: "Ledger",
    version: "1.0.0",
    servers: [{ url: "/ledger" }],
  }).document;
  // The same document with every `x-bunnery-encryption` taken out.
  const unmarkedDocument = JSON.parse(
    JSON.stringify(ledgerDocument, (key, value: unknown) =>
      key === "x-bunnery-encryption" ? undefined : value,
    ),
  ) as typeof ledgerDocument;
  ledger.get("/sealed/openapi.json", (_req, res) => res.json(ledgerDocument));
  app.use("/ledger", ledger);
  const documentUrl = "/ledger/sealed/openapi.json";
  const docsOptions = {
    dev: true,
    logger: noopLogger,
    csrfHeader: "x-jobs-csrf",
  };
  const docs = {
    served: createDocsUi({
      ...docsOptions,
      document: documentUrl,
      basePath: "/served/docs",
      encryption,
    }),
    plain: createDocsUi({
      ...docsOptions,
      document: documentUrl,
      basePath: "/ui/docs",
    }),
    thunk: createDocsUi({
      ...docsOptions,
      document: () => ledgerDocument,
      basePath: "/served-thunk/docs",
      encryption,
    }),
    unmarked: createDocsUi({
      ...docsOptions,
      document: () => unmarkedDocument,
      basePath: "/served-unmarked/docs",
      encryption,
    }),
  };
  for (const ui of Object.values(docs)) app.use(ui.basePath, ui.router);
  const tags = {
    jobs: await jobsUiMountTags(uis.jobs),
    security: await securityUiMountTags(uis.security),
  };
  const fns = { jobs: "mountJobsUi", security: "mountSecurityUi" } as const;

  const bundle = await encryptionBundle();
  app.get("/enc/:file", (req, res) => {
    const file = bundle.get(req.params.file);
    if (file === undefined) {
      res.status(404).send("not found");
      return;
    }
    res.setHeader("Content-Type", "text/javascript; charset=utf-8");
    res.send(file);
  });

  for (const ui of ENCRYPTED_UIS) {
    for (const mode of ENCRYPTED_MODES) {
      const basePath = `/host/${ui}/${mode}`;
      const handler: RouterHandler = (_req, res) => {
        const nonce = crypto.randomUUID().replaceAll("-", "");
        const config = {
          mode,
          basePath,
          module: tags[ui].module.href,
          fn: fns[ui],
          options: uis[ui].config,
          publicKey,
        };
        res.status(200);
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.setHeader(
          "Content-Security-Policy",
          `default-src 'self'; script-src 'self' 'nonce-${nonce}'; style-src 'self' 'nonce-${nonce}'; img-src 'self' data:; connect-src 'self'; font-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'`,
        );
        res.send(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Acme admin: ${ui}, ${mode}</title>
${tags[ui].html}
</head>
<body>
<main id="content"></main>
<script type="application/json" id="host-config">${JSON.stringify(config).replaceAll("<", "\\u003c")}</script>
<script type="module" nonce="${nonce}">${HOST_SCRIPT}</script>
</body>
</html>`);
      };
      app.get(basePath, handler);
      app.get(`${basePath}/*`, handler);
    }
  }
  await app.listen(port, "127.0.0.1");
  return {
    origin,
    uis,
    seen,
    jobs,
    auth,
    docs,
    authWire,
    close: async () => {
      await app.close();
      await jobsApi.close();
      await audienceApi.close();
      await jobs.close();
      securityApi.live.close();
      securityApi.close();
    },
  };
}

if (import.meta.main) {
  const host = await startEncryptedHost();
  for (const ui of ENCRYPTED_UIS) {
    for (const mode of ENCRYPTED_MODES) {
      console.log(`${host.origin}/host/${ui}/${mode}/`);
    }
    console.log(`${host.origin}/served/${ui}/`);
  }
  for (const path of [
    "/served/auth/sign-in",
    "/ui/auth/sign-in",
    "/served/docs/",
    "/served-thunk/docs/",
    "/served-unmarked/docs/",
    "/ui/docs/",
  ])
    console.log(`${host.origin}${path}`);
}
