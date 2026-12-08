/**
 * The security UI's idle timeout, over HTTP: the Sessions section, the
 * `idleText` wording the page carries, and the session routes the page
 * calls, on a control plane whose clock this example moves.
 *
 * ```bash
 * bun 03-idle/idle-timeout.ts
 * ```
 *
 * - **The Sessions section** (`/sessions`) is in `SECURITY_SECTIONS`, shown
 *   to an operator with `sessions:write`. The screen saves the setting when
 *   the API has the host's `sessions` hooks (`GET /meta`'s `sessions`), and
 *   is read-only without them.
 * - **`idleText`** replaces the warning's, the lock screen's, the tab's and
 *   the signed-out wording. It is checked when the UI is made (bun-common's
 *   `ConfigError`), and the page carries it in its configuration.
 * - **The page's calls**: `GET /session` says how long the timeout is
 *   (`idle.timeoutMs`), which the signed-out screen and `{duration}` show,
 *   and how much is left; `POST /session/activity` reports what the person
 *   did; at the end any call is `401 session_expired`, and the page calls
 *   `POST /session/end` before the sign-in redirect.
 */
import { generateKeyPairSync } from "node:crypto";
import { BunHttpAdapter, ConfigError } from "@kingsleyweb/bun-common";
import { createSecurityApi } from "@kingsleyweb/bun-security/control";
import type { SecurityApiOptions } from "@kingsleyweb/bun-security/control";
import type { SessionStateDto } from "@kingsleyweb/bun-security/control/contract";
import { memoryStore } from "@kingsleyweb/bun-security/store";
import {
  SECURITY_UI_CONFIG_ELEMENT_ID,
  securityUi,
} from "@kingsleyweb/bun-ui/security";
import type { SecurityUiConfig } from "@kingsleyweb/bun-ui/security";
import {
  SECURITY_SECTIONS,
  sectionsFor,
} from "@kingsleyweb/bun-ui/security/browser";
import { check, checkEqual, summary } from "../../jobs/shared/check";
import { show, step, title } from "../../jobs/shared/console";

title("the security UI's idle timeout: Sessions, idleText, the session routes");

const MINUTE = 60_000;
let time = Date.UTC(2026, 11, 5, 9, 0, 0);
const now = () => time;

/** The sessions the host's `end` signed out. */
const ended: string[] = [];

/** A control plane on the example's clock; `sessions` the host's hooks, or none. */
function controlPlane(sessions: SecurityApiOptions["sessions"]) {
  return createSecurityApi({
    store: memoryStore({ now }),
    now,
    basePath: "/admin/security-api",
    // The host's sign-in: the operator in `x-op`, their session `s-<op>`.
    authenticate: (req) => {
      const id = req.request.headers.get("x-op");
      return id === null ? null : { id, name: id, sessionId: `s-${id}` };
    },
    owners: ["alice"],
    allowWithoutStepUp: true,
    ...(sessions === undefined ? {} : { sessions }),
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
}

const api = controlPlane({
  // Your app's sign-out: here, a list.
  end: (operator) => {
    ended.push(operator.sessionId!);
  },
});
const idleText = {
  warningTitle: "Still with us?",
  signedOut: "You were away {duration}, so {app} signed you out.",
};
const ui = securityUi({
  api,
  basePath: "/admin/security",
  title: "Acme security",
  idleText,
  logger: () => {},
});

const app = new BunHttpAdapter(0, { logger: () => {} });
app.use(api.basePath, api.router);
app.use(ui.basePath, ui.router);
const server = await app.listen(0, "127.0.0.1");
const origin = `http://127.0.0.1:${server.port}`;

/** What this example reads of the API's answers. */
interface Answer extends Partial<SessionStateDto> {
  /** A problem's code. */
  readonly code?: string;
  /** `GET /meta`: whether the host's `sessions` hooks are set. */
  readonly sessions?: boolean;
}

/** Calls `<apiBase><route>` as alice, as the page does (the CSRF header on every call). */
async function call(
  apiBase: string,
  method: string,
  route: string,
  body?: unknown,
) {
  const response = await fetch(`${origin}${apiBase}${route}`, {
    method,
    headers: {
      "content-type": "application/json",
      "x-bun-security-csrf": "1",
      "x-op": "alice",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return {
    status: response.status,
    body: (text === "" ? {} : JSON.parse(text)) as Answer,
  };
}

/* ------------------------------------------------------------------ */
step("the Sessions section, for an operator with sessions:write");

const section = SECURITY_SECTIONS.find((each) => each.id === "sessions");
show("its entry", section);
checkEqual(
  "/sessions, needing sessions:write",
  [section?.label, section?.path, section?.needs],
  ["Sessions", "/sessions", "sessions:write"],
);
check(
  "listed for an admin",
  sectionsFor(SECURITY_SECTIONS, () => true).some(
    (each) => each.id === "sessions",
  ),
);
// Negative control: a viewer's permissions leave it out.
check(
  "left out for an operator who may only read",
  !sectionsFor(SECURITY_SECTIONS, (permission) =>
    permission.endsWith(":read"),
  ).some((each) => each.id === "sessions"),
);

/* ------------------------------------------------------------------ */
step("idleText: checked when the UI is made, carried by the page");

const page = await fetch(`${origin}/admin/security/sessions`);
const html = await page.text();
const raw = new RegExp(
  `<script type="application/json" id="${SECURITY_UI_CONFIG_ELEMENT_ID}"[^>]*>([\\s\\S]*?)</script>`,
).exec(html)?.[1];
const config = JSON.parse(raw ?? "null") as SecurityUiConfig;
show("the configuration's idleText", config.idleText);
checkEqual("the page carries it", config.idleText, idleText);
for (const [why, bad] of [
  ["{duration} in a title", { warningTitle: "Away {duration}?" }],
  ["a blank string", { signedOut: "  " }],
  ["an unknown key", { goodbye: "Bye" }],
] as const) {
  let thrown: unknown;
  try {
    securityUi({ api, basePath: "/admin/security", idleText: bad as never });
  } catch (error) {
    thrown = error;
  }
  check(
    `refused, ${why}: a ConfigError`,
    thrown instanceof ConfigError,
    String(thrown),
  );
}

/* ------------------------------------------------------------------ */
step("GET /meta: the API has the hooks the Sessions screen saves through");

checkEqual(
  "sessions: true",
  (await call(config.apiBase, "GET", "/meta")).body.sessions,
  true,
);
// Negative control: without the host's hooks the screen is read-only.
const bare = controlPlane(undefined);
app.use("/bare-api", bare.router);
checkEqual(
  "an API without them: sessions: false",
  (await call("/bare-api", "GET", "/meta")).body.sessions,
  false,
);
bare.close();

/* ------------------------------------------------------------------ */
step("the page's session routes, the timeout on at two minutes");

checkEqual(
  "off: GET /session's idle is null, and the page tracks nothing",
  (await call(config.apiBase, "GET", "/session")).body.idle,
  null,
);
const saved = await call(config.apiBase, "PUT", "/session-policy", {
  policy: {
    enabled: true,
    timeout: "2m",
    warnBefore: "30s",
    activity: ["pointer", "keyboard", "navigation", "write"],
    onExpire: "logout",
    unlockWith: "password",
  },
  revision: null,
});
checkEqual("the Sessions screen's Save changes: 200", saved.status, 200);
// The page asks again once saved; the session is timed from that request.
await call(config.apiBase, "GET", "/session");
time += 45_000;
const idle = (await call(config.apiBase, "GET", "/session")).body.idle;
show("GET /session's idle, 45 s on", idle);
checkEqual(
  "timeoutMs: the length the signed-out screen and {duration} show (2 minutes)",
  idle?.timeoutMs,
  2 * MINUTE,
);
checkEqual(
  "remainingMs: what is left; the warning starts 30 s before the end",
  [idle?.remainingMs, idle?.warnBeforeMs],
  [75_000, 30_000],
);
const reported = (
  await call(config.apiBase, "POST", "/session/activity", {
    kinds: ["pointer"],
  })
).body.idle;
checkEqual(
  "the page reports the pointer: the whole two minutes again",
  reported?.remainingMs,
  2 * MINUTE,
);

/* ------------------------------------------------------------------ */
step("two idle minutes: any call is refused, the page ends the session");

time += 2 * MINUTE + 1_000;
const refused = await call(config.apiBase, "GET", "/bans");
checkEqual(
  "401 session_expired: the page shows its signed-out screen",
  [refused.status, refused.body.code],
  [401, "session_expired"],
);
checkEqual("the host's end ran", ended, ["s-alice"]);
checkEqual(
  "POST /session/end, which the page calls before redirecting: 204",
  (await call(config.apiBase, "POST", "/session/end")).status,
  204,
);

api.close();
await app.close();
summary();
