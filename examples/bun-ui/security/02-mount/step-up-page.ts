/**
 * The security UI's own step-up page (#937), over HTTP: `securityUi({
 * stepUp: { endpoint } })` serves it at `ui.stepUpUrl`, which the API names
 * as its challenge, so the popup an action behind a step-up opens is this
 * page.
 *
 * ```bash
 * bun 02-mount/step-up-page.ts
 * ```
 *
 * - **The option.** `endpoint` is the step-up handler's base path on this
 *   origin: bun-auth's `stepUpHandler(auth)` mounts one at
 *   `"/api/auth-step-up"`. A URL on another origin is a `ConfigError`, and
 *   so is a path the UI's or the API's router would answer.
 * - **The page** is the kit's shell at `<basePath>/step-up`, behind the UI's
 *   own `authorize`, under the same nonce CSP; its configuration carries
 *   `stepUp: { endpoint, page }`, which the page reads to call the handler.
 * - **The challenge.** The API answers an action behind a step-up (the
 *   audit export, here) `401` with `stepUpUrl`: here the UI's page, from
 *   `securityStepUpUrl(basePath)`, which the API takes before the UI exists
 *   and which equals `ui.stepUpUrl` (normalised as `securityUi()` does).
 */
import { generateKeyPairSync } from "node:crypto";
import { BunHttpAdapter, ConfigError } from "@kingsleyweb/bun-common";
import { createSecurityApi } from "@kingsleyweb/bun-security/control";
import { memoryStore } from "@kingsleyweb/bun-security/store";
import {
  SECURITY_UI_CONFIG_ELEMENT_ID,
  securityStepUpUrl,
  securityUi,
} from "@kingsleyweb/bun-ui/security";
import type { SecurityUiConfig } from "@kingsleyweb/bun-ui/security";
import { check, checkEqual, summary } from "../../jobs/shared/check";
import { show, step, title } from "../../jobs/shared/console";
import { cspDirectives } from "../../jobs/shared/shell";

title("securityUi({ stepUp }): the UI's own step-up page");

const BASE_PATH = "/admin/security";
/** Where bun-auth's `stepUpHandler(auth)` mounts by default. */
const ENDPOINT = "/api/auth-step-up";
/** The page's address, before the API and the UI are made. */
const STEP_UP_PAGE = securityStepUpUrl(BASE_PATH);

const api = createSecurityApi({
  store: memoryStore(),
  basePath: "/admin/security-api",
  authenticate: (req) => {
    const id = req.request.headers.get("x-op");
    return id === null ? null : { id, name: id };
  },
  owners: ["alice"],
  // Every change needs a fresh confirmation; the page is the challenge.
  stepUp: {
    verify: () => false,
    challenge: () => STEP_UP_PAGE,
  },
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
const ui = securityUi({
  api,
  basePath: BASE_PATH,
  stepUp: { endpoint: ENDPOINT },
  // The page is the UI's: its guards cover it too.
  authorize: (req) => req.request.headers.get("x-op") !== null,
  logger: () => {},
});

/* ------------------------------------------------------------------ */
step("the option: the page's address, and the handler's in the config");

checkEqual("ui.stepUpUrl", ui.stepUpUrl, `${BASE_PATH}/step-up`);
checkEqual(
  "securityStepUpUrl(basePath): the same, known before the UI",
  STEP_UP_PAGE,
  ui.stepUpUrl,
);
checkEqual(
  "a trailing slash normalised as securityUi() does",
  [
    securityStepUpUrl(`${BASE_PATH}/`),
    securityUi({
      api,
      basePath: `${BASE_PATH}/`,
      stepUp: { endpoint: ENDPOINT },
      logger: () => {},
    }).stepUpUrl,
  ],
  [`${BASE_PATH}/step-up`, `${BASE_PATH}/step-up`],
);
let refusedBase = "(accepted)";
try {
  securityStepUpUrl("admin/security");
} catch (error) {
  refusedBase = error instanceof ConfigError ? error.message : String(error);
}
check(
  "a basePath securityUi() refuses: the same ConfigError",
  refusedBase === 'basePath must be an absolute path starting with "/"',
  refusedBase,
);
checkEqual("ui.config.stepUp", ui.config.stepUp, {
  endpoint: ENDPOINT,
  page: `${BASE_PATH}/step-up`,
});
checkEqual(
  "without the option: no page",
  securityUi({ api, logger: () => {} }).stepUpUrl,
  undefined,
);

/** The message `securityUi()` throws for `endpoint`, or `"(accepted)"`. */
function refusal(endpoint: string): string {
  try {
    securityUi({
      api,
      basePath: BASE_PATH,
      stepUp: { endpoint },
      logger: () => {},
    });
    return "(accepted)";
  } catch (error) {
    return error instanceof ConfigError ? error.message : String(error);
  }
}
for (const endpoint of [
  "https://auth.example.com/step-up",
  "//auth.example.com/step-up",
]) {
  const message = refusal(endpoint);
  show(endpoint, message);
  check(
    `${endpoint}: refused, another origin`,
    message.includes("must be on the UI's own origin"),
    message,
  );
}
check(
  "a path under the UI's basePath: refused",
  refusal(`${BASE_PATH}/auth`).includes("UI's basePath"),
);
check(
  "a path under the API's basePath: refused",
  refusal("/admin/security-api/auth").includes("API's basePath"),
);

const app = new BunHttpAdapter(0, { logger: () => {} });
app.use(api.basePath, api.router);
app.use(ui.basePath, ui.router);
const server = await app.listen(0, "127.0.0.1");
const origin = `http://127.0.0.1:${server.port}`;

/* ------------------------------------------------------------------ */
step("the page: the kit's shell at stepUpUrl, behind the UI's guards");

checkEqual(
  "signed out: refused by the UI's authorize",
  (await fetch(`${origin}${ui.stepUpUrl}`)).status,
  403,
);
const page = await fetch(`${origin}${ui.stepUpUrl}`, {
  headers: { "x-op": "alice" },
});
const html = await page.text();
checkEqual(
  "200, HTML, never cached",
  [page.status, page.headers.get("cache-control")],
  [200, "no-store"],
);
const raw = new RegExp(
  `<script type="application/json" id="${SECURITY_UI_CONFIG_ELEMENT_ID}"[^>]*>([\\s\\S]*?)</script>`,
).exec(html)?.[1];
const config = JSON.parse(raw ?? "null") as SecurityUiConfig;
checkEqual("its configuration names the handler", config.stepUp, {
  endpoint: ENDPOINT,
  page: `${BASE_PATH}/step-up`,
});
const csp = cspDirectives(page.headers.get("content-security-policy"));
show("directives", csp);
checkEqual(
  "connect-src: this origin, which reaches the handler",
  csp["connect-src"],
  ["'self'"],
);
checkEqual("frame-ancestors", csp["frame-ancestors"], ["'none'"]);
const inline = [...html.matchAll(/<script\b([^>]*)>/g)]
  .map(([, attributes]) => attributes ?? "")
  .filter(
    (attributes) =>
      !/\bsrc=/.test(attributes) &&
      !/type="application\/json"/.test(attributes),
  );
checkEqual("no inline script", inline, []);

/* ------------------------------------------------------------------ */
step("the challenge: the API names this page");

const exported = await fetch(`${origin}${api.basePath}/audit/export`, {
  headers: { "x-op": "alice" },
});
const problem = (await exported.json()) as {
  code?: string;
  stepUpUrl?: string;
};
show("the audit export, unconfirmed", {
  status: exported.status,
  ...problem,
});
checkEqual(
  "401 step_up_required, stepUpUrl the UI's page",
  [exported.status, problem.code, problem.stepUpUrl],
  [401, "step_up_required", ui.stepUpUrl],
);

api.close();
await app.close();
summary();
