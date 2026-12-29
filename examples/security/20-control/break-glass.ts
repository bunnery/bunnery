/**
 * The break-glass account: a way into the control plane when the host's own
 * sign-in is down, with a password and a TOTP code from the environment.
 * Run through the adapter's `fetch()`, with no socket.
 *
 * ```bash
 * bun 20-control/break-glass.ts
 * ```
 *
 * - **`breakGlass: { passwordHash, totpSecret }`** routes
 *   `POST /break-glass/session`: the password and a fresh code (RFC 6238,
 *   each used once) answer a 15-minute token, sent back in
 *   `x-bun-security-break-glass`. A wrong code is `401`.
 * - **The token acts as owner on global**: the host's `authenticate` and
 *   `authorize` are not asked.
 * - **`GET /operators/me` says `breakGlass: true`** for that session, and
 *   `false` for every other operator. Its `roles` lists role bindings and
 *   `owners` only, so it is empty there: read `breakGlass`, not `roles`, to
 *   tell a break-glass session.
 * - **A login alerts** (`breakGlass.login`, critical) through `onAlert`.
 */
import { generateKeyPairSync } from "node:crypto";
import { BunHttpAdapter } from "@bunnery/common";
import { createSecurityApi, totpCode } from "@bunnery/security/control";
import type { SecurityAlertDto } from "@bunnery/security/control/contract";
import { memoryStore } from "@bunnery/security/store";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("break-glass: the way in when sign-in is down");

/** The secret's bytes; a real one is `openssl rand 20`, kept beside the hash. */
const secretBytes = new TextEncoder().encode("example-totp-secret!");

/** `bytes` in RFC 4648 base32, the form authenticator apps read. */
function base32(bytes: Uint8Array): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += alphabet[(value << (5 - bits)) & 31];
  return out;
}

const PASSWORD = "an example passphrase, not a real one";
// The hash is what the environment holds, never the password. A low cost
// keeps the example quick; use argon2id's defaults in production.
const passwordHash = await Bun.password.hash(PASSWORD, {
  algorithm: "argon2id",
  memoryCost: 4096,
  timeCost: 1,
});

const alerts: SecurityAlertDto[] = [];
const api = createSecurityApi({
  store: memoryStore(),
  authenticate: (req) => {
    const id = req.request.headers.get("x-op");
    return id === null ? null : { id, name: id };
  },
  owners: ["alice"],
  allowWithoutStepUp: true,
  breakGlass: { passwordHash, totpSecret: base32(secretBytes) },
  onAlert: (alert) => alerts.push(alert),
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
  bans: { apiKeys: false, users: false },
  logger: () => {},
});
const app = new BunHttpAdapter(0, { logger: () => {} });
app.use(api.basePath, api.router);

/** What this example reads of the API's answers. */
interface Answer {
  /** A break-glass login's token. */
  readonly token?: string;
  /** A problem's code. */
  readonly code?: string;
  /** `GET /operators/me`'s operator id. */
  readonly id?: string;
  /** Whether it is a break-glass session. */
  readonly breakGlass?: boolean;
  /** Its roles. */
  readonly roles?: readonly { role: string; scope: string; source: string }[];
}

/** Calls the API with `headers`: the status and the parsed body. */
async function call(
  method: string,
  route: string,
  headers: Record<string, string>,
  body?: Record<string, string>,
): Promise<{ status: number; body: Answer }> {
  const response = await app.fetch(`${api.basePath}${route}`, {
    method,
    headers: {
      "content-type": "application/json",
      "x-bun-security-csrf": "1",
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  const parsed: unknown = text === "" ? {} : JSON.parse(text);
  return { status: response.status, body: readAnswer(parsed) };
}

/** Whether `value` is a JSON object. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The string at `key`, if it is one. */
function stringAt(
  record: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = record[key];
  return typeof value === "string" ? value : undefined;
}

/** What this example reads of an answer, checked field by field. */
function readAnswer(value: unknown): Answer {
  if (!isRecord(value)) return {};
  const roles = Array.isArray(value.roles)
    ? value.roles.filter(isRecord).map((role) => ({
        role: stringAt(role, "role") ?? "",
        scope: stringAt(role, "scope") ?? "",
        source: stringAt(role, "source") ?? "",
      }))
    : undefined;
  const token = stringAt(value, "token");
  const code = stringAt(value, "code");
  const id = stringAt(value, "id");
  return {
    ...(token === undefined ? {} : { token }),
    ...(code === undefined ? {} : { code }),
    ...(id === undefined ? {} : { id }),
    ...(typeof value.breakGlass === "boolean"
      ? { breakGlass: value.breakGlass }
      : {}),
    ...(roles === undefined ? {} : { roles }),
  };
}

/** The code an authenticator shows now. */
const codeNow = () => totpCode(secretBytes, Math.floor(Date.now() / 30_000));

/* ------------------------------------------------------------------ */
step("Signing in with the password and a code");

const wrong = await call(
  "POST",
  "/break-glass/session",
  {},
  {
    password: PASSWORD,
    code: codeNow() === "000000" ? "111111" : "000000",
  },
);
checkEqual("a wrong code is 401", wrong.status, 401);
const login = await call(
  "POST",
  "/break-glass/session",
  {},
  { password: PASSWORD, code: codeNow() },
);
check(
  "the password and a fresh code answer a token",
  login.status === 200 && typeof login.body.token === "string",
  login,
);
checkEqual(
  "the login alerted, as critical",
  alerts.map((alert) => [alert.kind, alert.severity]),
  [["breakGlass.login", "critical"]],
);
const asBreakGlass = { "x-bun-security-break-glass": login.body.token ?? "" };

/* ------------------------------------------------------------------ */
step("GET /operators/me: breakGlass, not roles");

const me = await call("GET", "/operators/me", asBreakGlass);
show("break-glass", me.body);
checkEqual(
  "breakGlass: true, and roles empty (it holds no binding)",
  [me.body.id, me.body.breakGlass, me.body.roles],
  ["break-glass", true, []],
);
checkEqual(
  "yet it acts as owner on global: it may bind a role",
  (
    await call("POST", "/role-bindings", asBreakGlass, {
      operator: "bob",
      role: "admin",
      scope: "global",
    })
  ).status,
  201,
);
const alice = await call("GET", "/operators/me", { "x-op": "alice" });
checkEqual(
  "any other operator: breakGlass false, roles from owners",
  [alice.body.breakGlass, alice.body.roles],
  [false, [{ role: "owner", scope: "global", source: "owners" }]],
);

summary();
