/**
 * A fake step-up handler for the e2e (#937): the HTTP contract bun-auth's
 * `stepUpHandler` serves, answered in the test with no better-auth —
 * `GET /state`, `POST /password` (`{ password }`), `POST /totp` (`{ code }`),
 * JSON in and out, problems as `application/problem+json` with a `code`
 * and the type `urn:bun-auth:error:<CODE>`.
 * Like the real one, a `POST` needs `Content-Type: application/json` (else
 * `415 UNSUPPORTED_MEDIA_TYPE`) and the page's own `Origin`: a missing or
 * foreign one is `403 FORBIDDEN_ORIGIN`.
 *
 * The operator is the harness's `op` cookie. A right password with
 * two-factor on sets a `fake_two_factor` cookie (the challenge) and asks for
 * the code; the right code sets the harness's one-time `stepped` cookie,
 * which the API's `stepUp.verify` takes, so a change retried afterwards
 * goes through.
 */
import type {
  BunHttpAdapter,
  BunRequest,
  BunResponse,
} from "@kingsleyweb/bun-common";

/** The password the fake takes. */
export const FAKE_PASSWORD = "correct horse battery";

/** The code the fake takes. */
export const FAKE_CODE = "424242";

/** The fake's knobs and what it saw. */
export interface FakeStepUp {
  /** Its base path. */
  readonly endpoint: string;
  /** Whether the operator has two-factor on (a code after the password). Default `true`. */
  twoFactor: boolean;
  /** Whether a session is there: `false` answers every route `401 UNAUTHORIZED`. Default `true`. */
  signedIn: boolean;
  /** Every request, `METHOD /route`, in order. */
  readonly calls: string[];
}

/** A cookie's value from a request. */
function cookieOf(req: BunRequest, name: string): string | undefined {
  for (const part of (req.request.headers.get("cookie") ?? "").split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return undefined;
}

/** Sends the handler's problem. */
function problem(res: BunResponse, status: number, code: string): void {
  res
    .status(status)
    .set("content-type", "application/problem+json")
    .set("cache-control", "no-store")
    .send(
      JSON.stringify({
        type: `urn:bun-auth:error:${code}`,
        title: code,
        status,
        code,
        detail: code,
      }),
    );
}

/** Sends JSON. */
function json(res: BunResponse, body: unknown, cookie?: string): void {
  if (cookie !== undefined) res.setHeader("set-cookie", cookie);
  res
    .status(200)
    .set("content-type", "application/json")
    .set("cache-control", "no-store")
    .send(JSON.stringify(body));
}

/** Mounts the fake at `endpoint` on `app`; `origin()` is the page's origin. */
export function mountFakeStepUp(
  app: BunHttpAdapter,
  endpoint: string,
  origin: () => string,
): FakeStepUp {
  const fake: FakeStepUp = {
    endpoint,
    twoFactor: true,
    signedIn: true,
    calls: [],
  };
  /** The checks every `POST` passes first; `true` when it answered. */
  const refused = (req: BunRequest, res: BunResponse): boolean => {
    if (
      !(req.request.headers.get("content-type") ?? "").startsWith(
        "application/json",
      )
    ) {
      problem(res, 415, "UNSUPPORTED_MEDIA_TYPE");
      return true;
    }
    if (req.request.headers.get("origin") !== origin()) {
      problem(res, 403, "FORBIDDEN_ORIGIN");
      return true;
    }
    if (!fake.signedIn) {
      problem(res, 401, "UNAUTHORIZED");
      return true;
    }
    return false;
  };
  app.get(`${endpoint}/state`, (req, res) => {
    fake.calls.push("GET /state");
    if (!fake.signedIn) return problem(res, 401, "UNAUTHORIZED");
    const op = cookieOf(req, "op") ?? "alice";
    json(res, {
      user: {
        id: op,
        email: `${op}@example.test`,
        name: op.charAt(0).toUpperCase() + op.slice(1),
      },
      twoFactor: fake.twoFactor,
      methods: fake.twoFactor ? ["totp"] : [],
    });
  });
  app.post(`${endpoint}/password`, (req, res) => {
    fake.calls.push("POST /password");
    if (refused(req, res)) return;
    const body = req.body as { password?: unknown } | undefined;
    if (body?.password !== FAKE_PASSWORD) {
      return problem(res, 401, "INVALID_CREDENTIALS");
    }
    if (fake.twoFactor) {
      return json(
        res,
        { next: "totp", methods: ["totp"] },
        "fake_two_factor=1; Path=/; SameSite=Strict",
      );
    }
    json(
      res,
      { ok: true },
      `stepped=${crypto.randomUUID()}; Path=/; SameSite=Strict`,
    );
  });
  app.post(`${endpoint}/totp`, (req, res) => {
    fake.calls.push("POST /totp");
    if (refused(req, res)) return;
    if (cookieOf(req, "fake_two_factor") !== "1") {
      return problem(res, 401, "CHALLENGE_EXPIRED");
    }
    const body = req.body as { code?: unknown } | undefined;
    if (body?.code !== FAKE_CODE) return problem(res, 401, "INVALID_CODE");
    json(
      res,
      { ok: true },
      `stepped=${crypto.randomUUID()}; Path=/; SameSite=Strict`,
    );
  });
  return fake;
}
