/**
 * The control plane's session routes (@bunnery/security's `GET /session`,
 * `POST /session/activity`, `/session/unlock` and `/session/end`) as a
 * `fetch`, over the kit's {@link FakeIdleServer}: what `mountIdleTimeout`
 * talks to in its DOM tests. Answers are shaped as the real routes answer
 * (the session's `idle` with `timeoutMs`, `401 session_expired` /
 * `session_locked`, `422 unlock_failed` with `attemptsLeft`, `204` on end),
 * and every request is logged with its method, path, headers and body.
 */
import type { IdleAnswer } from "../../../app/kit/idle/types";
import type { FakeIdleSetting } from "../../kit/app/idleServer";
import { FakeIdleServer } from "../../kit/app/idleServer";

/** One request the fake control plane received. */
export interface ControlPlaneRequest {
  /** `GET` or `POST`. */
  method: string;
  /** The path under the API's base (`/session/unlock`). */
  path: string;
  /** Its headers, names lower-cased. */
  headers: Record<string, string>;
  /** Its JSON body, when it had one. */
  body: Record<string, unknown> | undefined;
}

/** A JSON answer. */
function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** A problem answer, as the control plane's. */
function problem(status: number, code: string, extra: object = {}): Response {
  return json(status, { status, code, title: code, ...extra });
}

/** The fake control plane under `base`, over a {@link FakeIdleServer} with `setting`. */
export class FakeControlPlane {
  /** The session it answers for. */
  readonly server: FakeIdleServer;
  /** Every request, in order. */
  readonly requests: ControlPlaneRequest[] = [];
  /** Answers every route with this status instead (`404`: an API without the routes). */
  status: number | null = null;
  /** The API's base path. */
  readonly base: string;

  constructor(base: string, setting: Partial<FakeIdleSetting> | null = {}) {
    this.base = base;
    this.server = new FakeIdleServer(setting);
  }

  /** The requests to `path`. */
  to(path: string): ControlPlaneRequest[] {
    return this.requests.filter((request) => request.path === path);
  }

  /** The answer as the routes send it. */
  #reply(answer: IdleAnswer): Response {
    if (answer.kind === "refused")
      return problem(
        401,
        answer.reason === "locked" ? "session_locked" : "session_expired",
      );
    if (answer.kind === "failed")
      return problem(422, "unlock_failed", {
        attemptsLeft: answer.attemptsLeft,
      });
    return json(200, {
      operatorId: answer.operatorId,
      idle:
        answer.idle === null
          ? null
          : { ...answer.idle, timeoutMs: this.server.setting?.timeoutMs },
    });
  }

  /** The `fetch` the mount sends through. */
  readonly fetch = async (
    input: string,
    init: RequestInit,
  ): Promise<Response> => {
    const url = new URL(input, "http://localhost");
    if (!url.pathname.startsWith(`${this.base}/`))
      return problem(404, "not_found");
    const path = url.pathname.slice(this.base.length);
    const headers: Record<string, string> = {};
    new Headers(init.headers).forEach((value, name) => {
      headers[name] = value;
    });
    const body =
      typeof init.body === "string"
        ? (JSON.parse(init.body) as Record<string, unknown>)
        : undefined;
    const method = (init.method ?? "GET").toUpperCase();
    this.requests.push({ method, path, headers, body });
    if (this.status !== null) return problem(this.status, "nope");
    const calls = this.server.calls4();
    const signal = init.signal ?? new AbortController().signal;
    if (method === "GET" && path === "/session")
      return this.#reply(await calls.state({ signal }));
    if (method === "POST" && path === "/session/activity")
      return this.#reply(
        await calls.activity(body?.kinds as never, { signal }),
      );
    if (method === "POST" && path === "/session/unlock")
      return this.#reply(
        await calls.unlock(
          {
            ...(typeof body?.password === "string"
              ? { password: body.password }
              : {}),
            ...(typeof body?.code === "string" ? { code: body.code } : {}),
          },
          { signal },
        ),
      );
    if (method === "POST" && path === "/session/end") {
      await calls.end({ signal });
      return new Response(null, { status: 204 });
    }
    return problem(404, "not_found");
  };
}
