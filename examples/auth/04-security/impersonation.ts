/**
 * Impersonation and two-person approval: better-auth's admin plugin lets an
 * admin impersonate a user, and @bunnery/security's control plane must still see
 * one person, not two operators. Run through the adapter's `fetch()`, with
 * no socket.
 *
 * ```bash
 * bun 04-security/impersonation.ts
 * ```
 *
 * - `authOperator(auth)` names the impersonating admin as the operator's
 *   `realActor` (`{ id, name }`) on a session `/admin/impersonate-user`
 *   made; `GET /operators/me` shows it.
 * - Under `approvals: "two-person"` an approval is refused
 *   (`403 self_approval`) when its proposer and its decider share anyone
 *   among their operators and real actors. The admin cannot approve their
 *   own change by impersonating: forward (propose as themselves, approve as
 *   someone else), reverse (propose as someone else, approve as
 *   themselves, after stopping) or twice (two people impersonated). Each
 *   refused approval is then approved by a real second person.
 * - The audit records the real actor: `GET /audit?realActor=<admin id>`
 *   finds what the admin did while impersonating.
 * - `onBehalfOf: "read-only"` lets an impersonating admin read, and answers
 *   every change `403 acting_on_behalf`.
 * - `authorizeSecurityApi(auth, rules)` (role rules in place of `owners`)
 *   records the same `realActor`, so the same refusal holds on that path.
 * - A chain (admin X impersonates admin Y, then a user) names only Y, so
 *   @bunnery/auth warns at mount (`impersonation-chain`) when the admin plugin
 *   allows impersonating admins.
 */
import { generateKeyPairSync } from "node:crypto";
import { mountAuth } from "@bunnery/auth";
import { authorizeSecurityApi, roleRules } from "@bunnery/auth/authorize";
import { authOperator } from "@bunnery/auth/security";
import { BunHttpAdapter, createTestLogger, noopLogger } from "@bunnery/common";
import type { SecurityApiOptions } from "@bunnery/security/control";
import { createSecurityApi } from "@bunnery/security/control";
import { memoryStore } from "@bunnery/security/store";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { admin } from "better-auth/plugins";
import { cookieOf, jsonPost, PASSWORD, sharedOptions } from "../shared/auth";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("impersonation and two-person approval on bun-security's control plane");

/** better-auth's tables, kept here so the example can make one user an admin. */
const db: Record<string, Record<string, unknown>[]> = {
  user: [],
  session: [],
  account: [],
  verification: [],
};
const auth = betterAuth({
  ...sharedOptions(memoryAdapter(db)),
  plugins: [admin()],
});

const app = new BunHttpAdapter(0, { logger: noopLogger });
mountAuth(app, auth);

/** Signs `email` up through better-auth's route: its user id and session cookie. */
async function signUp(email: string, name: string) {
  const response = await app.fetch(
    "/api/auth/sign-up/email",
    jsonPost({ email, password: PASSWORD, name }),
  );
  const body = (await response.json()) as { user: { id: string } };
  return { id: body.user.id, cookie: cookieOf(response) };
}

const ada = await signUp("ada@example.test", "Ada");
const bea = await signUp("bea@example.test", "Bea");
const xavier = await signUp("xavier@example.test", "Xavier");
// Xavier administers the app's users: the admin plugin's `admin` role may
// impersonate any user who is not an admin.
const xavierRow = db.user?.find((user) => user.id === xavier.id);
if (xavierRow !== undefined) xavierRow.role = "admin";

/** The cookies a browser keeps after `response`, over `before`: the last value of each, an emptied one dropped. */
function browserCookies(response: Response, before: string): string {
  const jar = new Map<string, string>();
  const pairs = [
    ...before.split("; "),
    ...response.headers.getSetCookie().map((line) => line.split(";")[0] ?? ""),
  ];
  for (const pair of pairs) {
    const at = pair.indexOf("=");
    if (at > 0) jar.set(pair.slice(0, at), pair.slice(at + 1));
  }
  return [...jar]
    .filter(([, value]) => value !== "")
    .map(([name, value]) => `${name}=${value}`)
    .join("; ");
}

/** Xavier impersonating `userId`: his browser's cookies afterwards. */
async function impersonate(userId: string): Promise<string> {
  const response = await app.fetch(
    "/api/auth/admin/impersonate-user",
    jsonPost({ userId }, { cookie: xavier.cookie }),
  );
  check(
    `impersonate-user answers 200`,
    response.status === 200,
    response.status,
  );
  return browserCookies(response, xavier.cookie);
}

/** Stops an impersonation: the browser is Xavier's own again. */
async function stopImpersonating(cookie: string): Promise<string> {
  const response = await app.fetch(
    "/api/auth/admin/stop-impersonating",
    jsonPost({}, { cookie }),
  );
  check(
    "stop-impersonating answers 200",
    response.status === 200,
    response.status,
  );
  return browserCookies(response, cookie);
}

/** The options both control planes share; `onBehalfOf` differs. */
const common = {
  authenticate: authOperator(auth),
  owners: [ada.id, bea.id, xavier.id],
  // No step-up hook: a guarded change, such as a role binding, waits for a
  // second operator's approval.
  approvals: "two-person",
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
  logger: noopLogger,
} satisfies Partial<SecurityApiOptions>;

/** The control plane, with impersonation allowed (`onBehalfOf: "allow"`, the default). */
const api = createSecurityApi({
  ...common,
  store: memoryStore(),
  basePath: "/admin/security-api",
});
app.use(api.basePath, api.router);

/** A third, authorised by role rules in place of `owners`: every signed-in user may do everything. */
const { authenticate: _authenticate, owners: _owners, ...settings } = common;
const byRules = createSecurityApi({
  ...settings,
  ...authorizeSecurityApi(auth, roleRules({ admin: ["*"], user: ["*"] })),
  store: memoryStore(),
  basePath: "/admin/rules-api",
});
app.use(byRules.basePath, byRules.router);

/** A second one where an impersonating admin may only read. */
const readOnly = createSecurityApi({
  ...common,
  store: memoryStore(),
  onBehalfOf: "read-only",
  basePath: "/admin/read-only-api",
});
app.use(readOnly.basePath, readOnly.router);

/** What the example reads of the API's answers. */
interface Answer {
  /** A problem's code. */
  readonly code?: string;
  /** An approval's id. */
  readonly id?: string;
  /** The operator, on `/operators/me`. */
  readonly realActor?: { readonly id: string; readonly name?: string } | null;
  /** An approval's proposer's real actor. */
  readonly authorRealActor?: { readonly id: string } | null;
  /** A page of audit entries. */
  readonly items?: readonly {
    readonly actor: string;
    readonly action: string;
    readonly entry: {
      readonly actor: { readonly realActor?: { readonly id: string } };
    };
  }[];
}

/** Calls a control plane at `base` with `cookie`. */
async function call(
  method: string,
  route: string,
  cookie: string,
  body?: unknown,
  base = api.basePath,
) {
  const response = await app.fetch(`${base}${route}`, {
    method,
    headers: {
      "content-type": "application/json",
      // Every mutation carries the CSRF header (any value).
      "x-bun-security-csrf": "1",
      cookie,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  return {
    status: response.status,
    body: (text === "" ? {} : JSON.parse(text)) as Answer,
  };
}

let bindings = 0;
/** Proposes a role binding as `cookie`'s browser: the approval (a `202`). */
async function propose(cookie: string): Promise<Answer> {
  bindings += 1;
  const opened = await call("POST", "/role-bindings", cookie, {
    operator: `contractor-${bindings}`,
    role: "viewer",
    scope: "global",
  });
  checkEqual("proposed: 202, an approval opens", opened.status, 202);
  return opened.body;
}

/** Approves `id` as `cookie`'s browser. */
async function approve(id: string | undefined, cookie: string) {
  return await call("POST", `/approvals/${id}/approve`, cookie, {
    revision: 1,
  });
}

/* ------------------------------------------------------------------ */
step("authOperator: an impersonation session names the admin as realActor");
const asAda = await impersonate(ada.id);
const me = (await call("GET", "/operators/me", asAda)).body;
show("GET /operators/me, Xavier impersonating Ada", me);
checkEqual("the operator's realActor is Xavier", me.realActor, {
  id: xavier.id,
  name: "Xavier",
});
checkEqual(
  "control: Ada herself has no realActor",
  (await call("GET", "/operators/me", ada.cookie)).body.realActor,
  null,
);

/* ------------------------------------------------------------------ */
step("forward: Xavier proposes as himself, approves while impersonating Bea");
const forward = await propose(xavier.cookie);
const asBea = await impersonate(bea.id);
const forwardRefused = await approve(forward.id, asBea);
show("approve, Xavier as Bea", forwardRefused);
checkEqual("403 self_approval", forwardRefused.body.code, "self_approval");
checkEqual(
  "control: Bea herself approves it",
  (await approve(forward.id, bea.cookie)).status,
  200,
);

/* ------------------------------------------------------------------ */
step("reverse: Xavier proposes as Ada, stops, approves as himself");
const reverse = await propose(asAda);
checkEqual(
  "the approval recorded Xavier behind Ada",
  reverse.authorRealActor?.id,
  xavier.id,
);
const xavierAgain = await stopImpersonating(asAda);
const reverseRefused = await approve(reverse.id, xavierAgain);
checkEqual(
  "403 self_approval, though the impersonation has ended",
  reverseRefused.body.code,
  "self_approval",
);
checkEqual(
  "control: Bea approves it",
  (await approve(reverse.id, bea.cookie)).status,
  200,
);

/* ------------------------------------------------------------------ */
step("twice: Xavier proposes as Ada and approves as Bea");
const twice = await propose(await impersonate(ada.id));
const twiceRefused = await approve(twice.id, await impersonate(bea.id));
checkEqual("403 self_approval", twiceRefused.body.code, "self_approval");
checkEqual(
  "control: Bea herself approves it",
  (await approve(twice.id, bea.cookie)).status,
  200,
);

/* ------------------------------------------------------------------ */
step("the audit: ?realActor= finds what Xavier did while impersonating");
/** A user's name, for the output. */
const nameOf = (id: string): string =>
  ({ [ada.id]: "Ada", [bea.id]: "Bea", [xavier.id]: "Xavier" })[id] ?? id;
const byXavier =
  (await call("GET", `/audit?realActor=${xavier.id}&limit=100`, ada.cookie))
    .body.items ?? [];
show(
  "entries made with Xavier behind the operator",
  byXavier.map((item) => `${item.action} as ${nameOf(item.actor)}`),
);
check(
  "some entries, each with Xavier as the real actor",
  byXavier.length > 0 &&
    byXavier.every((item) => item.entry.actor.realActor?.id === xavier.id),
  byXavier,
);
check(
  "none is filed under Xavier's own id",
  byXavier.every((item) => item.actor !== xavier.id),
  byXavier,
);
checkEqual(
  "control: nobody acted behind Ada's own id",
  (await call("GET", `/audit?realActor=${ada.id}`, ada.cookie)).body.items,
  [],
);

/* ------------------------------------------------------------------ */
step(
  'onBehalfOf: "read-only": an impersonating admin reads, but changes nothing',
);
const asAdaAgain = await impersonate(ada.id);
checkEqual(
  "a read while impersonating: 200",
  (await call("GET", "/services", asAdaAgain, undefined, readOnly.basePath))
    .status,
  200,
);
const change = await call(
  "POST",
  "/groups",
  asAdaAgain,
  { id: "storefront", name: "Storefront" },
  readOnly.basePath,
);
show("a change while impersonating", change);
checkEqual("403 acting_on_behalf", change.body.code, "acting_on_behalf");
checkEqual(
  "control: Ada herself makes it",
  (
    await call(
      "POST",
      "/groups",
      ada.cookie,
      { id: "storefront", name: "Storefront" },
      readOnly.basePath,
    )
  ).status,
  201,
);

/* ------------------------------------------------------------------ */
step("authorizeSecurityApi: role rules record the real actor too");
const rulesMe = (
  await call("GET", "/operators/me", asAdaAgain, undefined, byRules.basePath)
).body;
checkEqual("the operator's realActor is Xavier", rulesMe.realActor, {
  id: xavier.id,
  name: "Xavier",
});
const opened = await call(
  "POST",
  "/role-bindings",
  xavierAgain,
  { operator: "contractor-rules", role: "viewer", scope: "global" },
  byRules.basePath,
);
checkEqual("Xavier proposes as himself: 202", opened.status, 202);
const rulesRefused = await call(
  "POST",
  `/approvals/${opened.body.id}/approve`,
  asAdaAgain,
  { revision: 1 },
  byRules.basePath,
);
show("approve, Xavier as Ada", rulesRefused);
checkEqual("403 self_approval", rulesRefused.body.code, "self_approval");
checkEqual(
  "control: Bea herself approves it",
  (
    await call(
      "POST",
      `/approvals/${opened.body.id}/approve`,
      bea.cookie,
      { revision: 1 },
      byRules.basePath,
    )
  ).status,
  200,
);

/* ------------------------------------------------------------------ */
step("the impersonation-chain warning at mount");
/** The warnings mounting an instance with `plugin` logs. */
function warningsFor(plugin: ReturnType<typeof admin>): string[] {
  const { logger, events } = createTestLogger();
  const other = betterAuth({
    ...sharedOptions(
      memoryAdapter({ user: [], session: [], account: [], verification: [] }),
    ),
    plugins: [plugin],
  });
  mountAuth(new BunHttpAdapter(0, { logger }), other);
  return events
    .filter((event) => event.level === "warn")
    .map((event) => String(event.fields?.warning));
}
const chained = warningsFor(admin({ allowImpersonatingAdmins: true }));
show("allowImpersonatingAdmins: true", chained);
checkEqual("warns impersonation-chain", chained, ["impersonation-chain"]);
checkEqual(
  "control: the admin plugin's defaults are quiet",
  warningsFor(admin()),
  [],
);

summary();
