/**
 * When the request's own response cannot carry an error's answer (a
 * before-write hook refused it, or a transform threw on its stream), the
 * answer goes on a fresh response that keeps the refused one's request-wide
 * headers (CORS, `Vary`, a security policy) and none of its own
 * (`Set-Cookie`, `Location`, its `Content-*`, `ETag`, `Last-Modified`).
 */
import type { BunRequest } from "../lib/BunRequest";
import type { BunResponse } from "../lib/BunResponse";
import { describe, expect, it } from "bun:test";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";
import { requestId } from "../lib/requestId";

/** The status an error carries, else 500. */
function statusOf(error: unknown): number {
  return typeof error === "object" &&
    error !== null &&
    "status" in error &&
    typeof error.status === "number"
    ? error.status
    : 500;
}

/** Sets one of each kind of header on `res`. */
function setBoth(res: BunResponse): void {
  res.setHeader("access-control-allow-origin", "https://app.example.com");
  res.setHeader("content-security-policy", "default-src 'self'");
  res.setHeader("vary", "Origin");
  res.setHeader("set-cookie", "session=1; Path=/");
  res.setHeader("location", "/elsewhere");
  res.setHeader("etag", '"abc"');
}

/** What survives: the request-wide headers, and none of the response's own. */
function expectKept(response: Response): void {
  expect(response.headers.get("access-control-allow-origin")).toBe(
    "https://app.example.com",
  );
  expect(response.headers.get("vary")).toBe("Origin");
  expect(response.headers.getSetCookie()).toEqual([]);
  expect(response.headers.get("location")).toBeNull();
  expect(response.headers.get("etag")).toBeNull();
}

describe("an error answered on a fresh response", () => {
  it("keeps a before-write refusal's request-wide headers, on the handler's answer", async () => {
    const app = new BunHttpAdapter();
    app.get("/", (_req: BunRequest, res: BunResponse) => {
      setBoth(res);
      res.json({ secret: true });
    });
    app.addBeforeWriteHook(({ phase }) => {
      if (phase === "response") {
        throw Object.assign(new Error("refused"), { status: 403 });
      }
    });
    app.setErrorHandler((error: unknown, _req, res) => {
      res.status(statusOf(error)).json({ error: "refused" });
    });
    const response = await app.fetch("/");
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "refused" });
    expectKept(response);
    // The page's own policy stays, set for the whole request.
    expect(response.headers.get("content-security-policy")).toBe(
      "default-src 'self'",
    );
  });

  it("keeps them on the final page too, under the page's own policy", async () => {
    const app = new BunHttpAdapter();
    app.get("/", (_req: BunRequest, res: BunResponse) => {
      setBoth(res);
      res.json({ secret: true });
    });
    app.addBeforeWriteHook(({ phase }) => {
      if (phase === "response") {
        throw Object.assign(new Error("refused"), { status: 403 });
      }
    });
    const response = await app.fetch("/");
    expect(response.status).toBe(403);
    expect(response.headers.get("content-type")).toBe(
      "text/html; charset=utf-8",
    );
    expect(response.headers.get("content-security-policy")).toBe(
      "default-src 'none'",
    );
    expectKept(response);
  });

  it("keeps them when a transform threw on the stream, and the handler can still write", async () => {
    const app = new BunHttpAdapter();
    app.get("/", (_req: BunRequest, res: BunResponse) => {
      setBoth(res);
      res.addResponseTransform({
        transform(response: Response): Response {
          if (response.status === 500) {
            return response;
          }
          throw new Error("not this one");
        },
      });
      res.write("first");
    });
    app.setErrorHandler((_error: unknown, _req: BunRequest, res) => {
      res.status(500).write("fai");
      void res.end("led");
    });
    const response = await app.fetch("/");
    expect([response.status, await response.text()]).toEqual([500, "failed"]);
    expectKept(response);
  });

  it("still echoes requestId()'s header", async () => {
    const app = new BunHttpAdapter();
    app.use(requestId());
    let id: string | undefined;
    app.get("/", (req: BunRequest, res: BunResponse) => {
      id = req.id;
      res.json({ ok: true });
    });
    app.addBeforeWriteHook(({ phase }) => {
      if (phase === "response") {
        throw new Error("refused");
      }
    });
    const response = await app.fetch("/");
    expect(response.status).toBe(500);
    expect(id).toBeString();
    expect(response.headers.get("x-request-id")).toBe(id!);
  });
});
