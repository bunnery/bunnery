/**
 * `describeAuthHandler(auth)`: the description served as JSON from one
 * route, for sign-in pages on another origin than the instance (the app
 * runs it beside better-auth and names its URL in the pages' `configUrl`).
 */
import type { RouterHandler } from "@bunnery/common";
import type { AuthInstance } from "../types";
import { resolveLogger } from "@bunnery/common/lib/logging";
import { describeAuth } from "./describe";

/**
 * A @bunnery/common handler answering `GET` and `HEAD` with
 * {@link describeAuth}'s JSON (`Cache-Control: no-store`), and passing any
 * other method on. Takes `describeAuth`'s options; give `authBase` as an
 * absolute URL when the pages calling it live on another origin. A failure to
 * describe the instance is logged and answered `500`.
 *
 * ```ts
 * app.get("/auth/config.json", describeAuthHandler(auth, { authBase: "https://id.example.com/api/auth" }));
 * ```
 *
 * @throws @bunnery/common's `ConfigError` as `describeAuth` does, at once.
 */
export function describeAuthHandler(
  auth: AuthInstance,
  options: Parameters<typeof describeAuth>[1] = {},
): RouterHandler {
  // Checked now, so a mistake fails at start-up, not on the first request.
  const first = describeAuth(auth, options);
  first.catch(() => {});
  const logger = resolveLogger(options?.logger).child({}, { name: "bun-auth" });
  return async (req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      next();
      return;
    }
    let json: string;
    try {
      json = JSON.stringify(await describeAuth(auth, options));
    } catch (error) {
      logger.error("describeAuthHandler could not describe the instance", {
        error,
      });
      res.status(500);
      res.setHeader("Content-Type", "application/problem+json");
      res.setHeader("Cache-Control", "no-store");
      res.send(
        JSON.stringify({
          type: "about:blank",
          title: "Internal Server Error",
          status: 500,
        }),
      );
      return;
    }
    res.status(200);
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (req.method === "HEAD") {
      res.setHeader(
        "Content-Length",
        String(new TextEncoder().encode(json).byteLength),
      );
      void res.end();
      return;
    }
    res.send(json);
  };
}
