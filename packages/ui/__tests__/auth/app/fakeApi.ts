/**
 * A stand-in for better-auth's routes, for the pages' DOM tests: each
 * `"VERB /path"` answers what its handler returns, every call is recorded
 * with its body, and an unhandled route answers 404 (and is recorded, so a
 * test sees a call it did not expect).
 */

/** One answer: a status, a JSON body and headers. */
export interface FakeAnswer {
  status?: number;
  body?: unknown;
  headers?: Record<string, string>;
}

/** A recorded call. */
export interface FakeCall {
  route: string;
  body: unknown;
}

/** A route's handler: the parsed body in, an answer (or a promise of one) out. */
export type FakeHandler = (body: unknown) => FakeAnswer | Promise<FakeAnswer>;

/** The fake: its `fetch` for `boot({ client: { fetch } })`, and the calls it saw. */
export interface FakeApi {
  fetch: typeof fetch;
  calls: FakeCall[];
  /** The bodies sent to `route`, in order. */
  bodies: (route: string) => unknown[];
}

/** better-auth's base path in the fixture description. */
const BASE = "/api/auth";

/** See the module comment. `routes` may be changed after it is made. */
export function fakeApi(routes: Record<string, FakeHandler> = {}): FakeApi {
  const calls: FakeCall[] = [];
  const handle = async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const path = url.pathname.startsWith(BASE)
      ? url.pathname.slice(BASE.length)
      : url.pathname;
    const route = `${request.method} ${path}`;
    const text = request.method === "GET" ? "" : await request.text();
    const body: unknown = text === "" ? undefined : JSON.parse(text);
    calls.push({ route, body });
    const handler = routes[route];
    const answer: FakeAnswer =
      handler === undefined
        ? { status: 404, body: { code: "NOT_FOUND", message: "Not found" } }
        : await handler(body);
    return new Response(
      answer.body === undefined ? "null" : JSON.stringify(answer.body),
      {
        status: answer.status ?? 200,
        headers: { "content-type": "application/json", ...answer.headers },
      },
    );
  };
  return {
    fetch: handle as typeof fetch,
    calls,
    bodies: (route) =>
      calls.filter((call) => call.route === route).map((call) => call.body),
  };
}

/** A signed-in session as `GET /get-session` answers it. */
export function sessionOf(
  email: string,
  user: Record<string, unknown> = {},
): FakeAnswer {
  const now = new Date().toISOString();
  return {
    body: {
      session: {
        id: "session-1",
        userId: "user-1",
        token: "token-not-a-real-secret",
        expiresAt: now,
        createdAt: now,
        updatedAt: now,
      },
      user: {
        id: "user-1",
        email,
        name: "Jane Doe",
        emailVerified: true,
        createdAt: now,
        updatedAt: now,
        ...user,
      },
    },
  };
}
