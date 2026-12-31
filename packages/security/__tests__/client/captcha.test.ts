/**
 * `@bunnery/security/client`: `captchaRetry()` and `captchaToken()` on a
 * real `@bunnery/client` against a real gate (`withSecurity`, a proof of
 * work rule), in process: a refused call is solved and sent once more with
 * the token and its provider, its body intact; what is not retried (a
 * stream, a refusal with no header, an outage, another 403, a second
 * refusal); and the token put on before sending. The entry's run-time
 * imports stay inside the browser-safe modules.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@bunnery/client";
import type { ClientMiddleware, RequestContext } from "@bunnery/client";
import { describe, expect, it } from "bun:test";
import { captchaProviders } from "../../lib/captcha/providers";
import { solveCaptchaProblem } from "../../lib/challenge/browser/index";
import type {
  CaptchaProblem,
  CaptchaSolution,
} from "../../lib/challenge/browser/index";
import { powChallenge } from "../../lib/challenge/pow";
import { captchaRetry, captchaToken } from "../../lib/client/index";
import { createSecurity } from "../../lib/index";
import type { SecurityPolicy } from "../../lib/index";
import { withSecurity } from "../../lib/serve/index";
import { PACKAGE_ROOT, runtimeImports } from "../importGraph";

/** The routes the test client calls. */
interface Routes {
  "POST /form": {
    body: { name: string };
    responses: {
      200: { name: string; token: string | null };
      403: { code: string };
    };
  };
  "GET /open": {
    responses: {
      200: { name: string; token: string | null };
      403: { code: string };
    };
  };
}

const POW_SECRET = "client-pow-secret-0123456789-0123456789";

/** A guarded app: `/form` needs a proof of work; what reached the handler. */
function app(policy?: SecurityPolicy) {
  const reached: { path: string; body: string; token: string | null }[] = [];
  const security = createSecurity<Request>({
    policy: policy ?? {
      captcha: {
        rules: [
          { id: "form", when: { path: { equals: "/form" } }, provider: "pow" },
        ],
      },
    },
    logger: () => {},
    captcha: captchaProviders({
      pow: powChallenge({ secret: POW_SECRET, maxNumber: 2000 }),
    }),
  });
  const handler = withSecurity(
    security,
    async (request: Request) => {
      const body = request.body === null ? "" : await request.text();
      const token = request.headers.get("x-captcha-response");
      reached.push({ path: new URL(request.url).pathname, body, token });
      const name =
        body === "" ? "" : (JSON.parse(body) as { name: string }).name;
      return Response.json({ name, token });
    },
    { logger: () => {} },
  );
  const server = { requestIP: () => ({ address: "203.0.113.7" }) };
  const sent: Request[] = [];
  const fetch = async (request: Request) => {
    sent.push(request.clone() as Request);
    return await handler(request as Request, server);
  };
  return { reached, sent, fetch };
}

/** A client over `fetch` with `middleware`. */
function client(
  fetch: (request: Request) => Promise<Response>,
  middleware: ClientMiddleware[],
) {
  return createClient<Routes>({
    baseUrl: "http://app.test",
    fetch,
    retry: false,
    middleware,
  });
}

describe("captchaRetry", () => {
  it("solves the refusal and sends the call once more with the token and its provider, the body intact", async () => {
    const { fetch, reached, sent } = app();
    const problems: CaptchaProblem[] = [];
    const api = client(fetch, [
      captchaRetry({
        solve: (problem) => {
          problems.push(problem);
          return solveCaptchaProblem(problem);
        },
      }),
    ]);
    const result = await api.post("/form", { body: { name: "ada" } });
    expect(result.response.status).toBe(200);
    expect(result.data).toMatchObject({ name: "ada" });
    expect(problems.map((p) => p.code)).toEqual(["captcha_required"]);
    expect(sent).toHaveLength(2);
    expect(sent[1]?.headers.get("x-captcha-provider")).toBe("pow");
    expect(sent[1]?.headers.get("x-captcha-response")?.length).toBeGreaterThan(
      10,
    );
    expect(reached).toEqual([
      { path: "/form", body: '{"name":"ada"}', token: expect.any(String) },
    ]);
  });

  it("negative control: without it the refusal comes back, and the handler is never reached", async () => {
    const { fetch, reached } = app();
    const result = await client(fetch, []).post("/form", {
      body: { name: "ada" },
    });
    expect(result.response.status).toBe(403);
    expect(reached).toEqual([]);
  });

  it("solves a captcha_failed refusal too, which carries a fresh challenge", async () => {
    const { fetch, reached } = app();
    const codes: string[] = [];
    const api = client(fetch, [
      captchaRetry({
        solve: (problem) => {
          codes.push(problem.code);
          return solveCaptchaProblem(problem);
        },
      }),
      // A stale token put on before sending: refused, then solved afresh.
      captchaToken(() => "not-an-answer"),
    ]);
    const result = await api.post("/form", { body: { name: "ada" } });
    expect(codes).toEqual(["captcha_failed"]);
    expect(result.response.status).toBe(200);
    expect(reached).toHaveLength(1);
  });

  it("retries once: a second refusal is returned as it came", async () => {
    const { fetch, sent } = app();
    let solved = 0;
    const api = client(fetch, [
      captchaRetry({
        solve: (problem) => {
          solved++;
          return {
            header: problem.captcha.header ?? "x-captcha-response",
            token: "wrong",
          };
        },
      }),
    ]);
    const result = await api.post("/form", { body: { name: "ada" } });
    expect(result.response.status).toBe(403);
    expect(solved).toBe(1);
    expect(sent).toHaveLength(2);
  });

  it("gives up when solve answers undefined, returning the refusal readable", async () => {
    const { fetch } = app();
    const api = client(fetch, [captchaRetry({ solve: () => undefined })]);
    const result = await api.post("/form", { body: { name: "ada" } });
    expect(result.response.status).toBe(403);
    expect(result.error).toMatchObject({ code: "captcha_required" });
  });

  it("leaves a call that was not refused, and another 403, alone", async () => {
    const { fetch, sent } = app();
    let solved = 0;
    const retry = captchaRetry({
      solve: () => {
        solved++;
        return undefined;
      },
    });
    const open = await client(fetch, [retry]).get("/open");
    expect(open.response.status).toBe(200);
    const forbidden = await client(
      async () =>
        Response.json(
          { code: "forbidden" },
          {
            status: 403,
            headers: { "content-type": "application/problem+json" },
          },
        ),
      [retry],
    ).get("/open");
    expect(forbidden.response.status).toBe(403);
    expect(forbidden.error).toEqual({ code: "forbidden" });
    expect(solved).toBe(0);
    expect(sent).toHaveLength(1);
  });

  /** A refusal, as `next()` answers it. */
  const refusal = (
    captcha: Record<string, unknown>,
    code = "captcha_required",
    status = 403,
  ) =>
    Response.json(
      { type: "about:blank", title: "Forbidden", status, code, captcha },
      { status, headers: { "content-type": "application/problem+json" } },
    );

  /** A call's context, as the client builds it. */
  const contextOf = (
    body: RequestContext["options"]["body"],
  ): RequestContext => ({
    key: "POST /form",
    method: "POST",
    path: "/form",
    options: { body },
    attempt: 1,
    request: new Request("http://app.test/form", {
      method: "POST",
      body: body instanceof ReadableStream ? body : JSON.stringify(body),
      duplex: "half",
    }),
  });

  it("does not retry a body that is a stream, a refusal naming no header, or an outage", async () => {
    let solved = 0;
    const retry = captchaRetry({
      solve: () => {
        solved++;
        return { header: "x-captcha-response", token: "t" };
      },
    });
    const offer = {
      providers: [{ provider: "pow", field: "altcha", data: {} }],
      header: "x-captcha-response",
    };
    let calls = 0;
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("{}"));
        controller.close();
      },
    });
    const cases: [RequestContext["options"]["body"], Response][] = [
      [stream, refusal(offer)],
      [{ name: "a" }, refusal({ providers: offer.providers })],
      [{ name: "a" }, refusal(offer, "captcha_unavailable", 503)],
    ];
    for (const [body, answer] of cases) {
      const got = await retry(contextOf(body), async () => {
        calls++;
        return answer.clone() as Response;
      });
      expect(got.status).toBe(answer.status);
    }
    expect(calls).toBe(3);
    expect(solved).toBe(0);
  });

  it("refuses a solve that is not a function", () => {
    expect(() =>
      captchaRetry({ solve: undefined as unknown as () => undefined }),
    ).toThrow("captchaRetry(): solve must be a function");
  });
});

describe("captchaToken", () => {
  it("puts the token on before sending, in x-captcha-response or the header and provider a solution names", async () => {
    const { fetch, sent } = app({});
    const tokens: (string | CaptchaSolution | undefined)[] = [
      "v3-token",
      { header: "x-my-captcha", token: "t2", provider: "recaptcha" },
      undefined,
    ];
    const keys: string[] = [];
    const api = client(fetch, [
      captchaToken((ctx) => {
        keys.push(ctx.key);
        return tokens.shift();
      }),
    ]);
    await api.get("/open");
    await api.get("/open");
    await api.get("/open");
    expect(keys).toEqual(["GET /open", "GET /open", "GET /open"]);
    expect(sent[0]?.headers.get("x-captcha-response")).toBe("v3-token");
    expect(sent[1]?.headers.get("x-my-captcha")).toBe("t2");
    expect(sent[1]?.headers.get("x-captcha-provider")).toBe("recaptcha");
    expect(sent[2]?.headers.has("x-captcha-response")).toBe(false);
  });

  it("leaves a request that carries the header already as it is", async () => {
    const ctx = contextOf();
    ctx.request.headers.set("x-captcha-response", "mine");
    await captchaToken(async () => "other")(
      ctx,
      async () => new Response("ok"),
    );
    expect(ctx.request.headers.get("x-captcha-response")).toBe("mine");
    expect(ctx.request.headers.has("x-captcha-provider")).toBe(false);
  });

  it("refuses a getToken that is not a function", () => {
    expect(() => captchaToken("t" as unknown as () => string)).toThrow(
      "captchaToken(): getToken must be a function",
    );
  });

  /** A GET's context. */
  function contextOf(): RequestContext {
    return {
      key: "GET /open",
      method: "GET",
      path: "/open",
      options: {},
      attempt: 1,
      request: new Request("http://app.test/open"),
    };
  }
});

describe("./client's import graph", () => {
  const ENTRY = join(PACKAGE_ROOT, "lib/client/index.ts");

  it("imports, at run time, only the browser-safe refusal check: no package, no node:*, no server module", () => {
    const { found, files } = runtimeImports(ENTRY);
    expect(found).toEqual([]);
    expect(files).toEqual([
      "lib/client/index.ts",
      "lib/challenge/browser/captchaProblem.ts",
    ]);
  });

  it("negative control: a planted value import of @bunnery/client is found", () => {
    const { found } = runtimeImports(ENTRY, (file) =>
      file === ENTRY
        ? `import { createClient } from "@bunnery/client";\n${readFileSync(file, "utf8")}`
        : readFileSync(file, "utf8"),
    );
    expect(found).toEqual([["lib/client/index.ts", "@bunnery/client"]]);
  });
});
