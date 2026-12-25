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
 * stream's reply is not read), and the status. It records every WebSocket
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
 */
import type { RouterHandler } from "@bunnery/common";
import type { JobsUi } from "../../../lib/jobs/types";
import type { SecurityUi } from "../../../lib/security/types";
import { BunHttpAdapter, noopLogger } from "@bunnery/common";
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
  };
  rec.requests.push(entry);
  if (request.method !== "GET" && request.method !== "HEAD") entry.body = text(await request.clone().arrayBuffer());
  const response = await nativeFetch(request);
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
  const server = await app.listen(0, "127.0.0.1");
  return {
    origin: `http://127.0.0.1:${server.port}`,
    uis,
    seen,
    jobs,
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
}
