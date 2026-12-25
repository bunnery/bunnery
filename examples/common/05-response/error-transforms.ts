/**
 * Response transforms on error answers: `res.addResponseTransform(t, {
 * errors: true })` runs a transform on the adapter's own answer to an error
 * nobody handled, for a transform without which nothing may be sent (one that
 * signs or encrypts). Run through the adapter's `fetch()`, no socket.
 *
 * ```bash
 * bun 05-response/error-transforms.ts
 * ```
 *
 * - Without `errors: true`, the adapter's error answer never sees the
 *   transform: it is built on a response of its own.
 * - It runs once for each answer, the route's or the error's.
 * - When it throws on the error answer, the client gets the adapter's bare
 *   error page, never the answer untransformed.
 * - A transform that answers without the body it was given cancels it, so
 *   what writes a stream stops.
 * - An adapter of your own that answers errors outside `res` calls
 *   `applyErrorTransforms(request, response)` on them, with the `Request`
 *   it served.
 */
import { createHmac } from "node:crypto";
import type {
  BunRequest,
  BunResponse,
  NextFunction,
  BunResponseTransform,
} from "@bunnery/common";
import {
  applyErrorTransforms,
  BunHttpAdapter,
  BunRouter,
  noopLogger,
  sleep,
} from "@bunnery/common";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("Response transforms on error answers");

const SIGNING_KEY = "demo-signing-key-not-a-real-secret";

/** `response` with an `x-signature` over its status and, when given, its body. */
function signed(response: Response, body: unknown): Response {
  const text = typeof body === "string" ? body : "";
  const signature = createHmac("sha256", SIGNING_KEY)
    .update(`${response.status}:${text}`)
    .digest("base64url");
  const headers = new Headers(response.headers);
  headers.set("x-signature", signature);
  return new Response(response.body, { status: response.status, headers });
}

/** Counts its runs, and signs. */
let runs = 0;
const sign: BunResponseTransform = {
  transform(response, { body }) {
    runs += 1;
    return signed(response, body);
  },
};

/** An app whose every answer goes through `sign`, with `errors` as given. */
function makeApp(errors: boolean, transform: BunResponseTransform = sign) {
  const app = new BunHttpAdapter(0, { logger: noopLogger });
  app.use((_req: BunRequest, res: BunResponse, next: NextFunction) => {
    res.addResponseTransform(transform, { errors });
    next();
  });
  app.get("/order", (_req: BunRequest, res: BunResponse) => {
    res.json({ id: 7 });
  });
  app.get("/broken", () => {
    throw new Error("the database is down");
  });
  return app;
}

/* ------------------------------------------------------------------ */
step("Without errors: true, the adapter's error answer is not signed");
{
  const app = makeApp(false);
  const ok = await app.fetch("/order");
  check("a route's answer is", ok.headers.has("x-signature"));
  const failed = await app.fetch("/broken");
  checkEqual(
    "the adapter's 500 is not",
    [failed.status, failed.headers.get("x-signature")],
    [500, null],
  );
}

/* ------------------------------------------------------------------ */
step("With errors: true, it is, once per answer");
{
  const app = makeApp(true);
  runs = 0;
  const failed = await app.fetch("/broken");
  show("the 500's headers", Object.fromEntries(failed.headers));
  check(
    "the adapter's 500 is signed",
    failed.status === 500 && failed.headers.has("x-signature"),
  );
  checkEqual("the transform ran once", runs, 1);
  runs = 0;
  await app.fetch("/order");
  checkEqual("and once for a route's answer", runs, 1);
}

/* ------------------------------------------------------------------ */
step("A transform that throws on the error answer: the bare error page");
{
  const refusing: BunResponseTransform = {
    transform(response) {
      if (response.status >= 500)
        throw new Error("the signing service is down");
      return signed(response, undefined);
    },
  };
  const app = makeApp(true, refusing);
  const failed = await app.fetch("/broken");
  checkEqual(
    "a 500 with no signature: never the answer untransformed",
    [failed.status, failed.headers.get("x-signature")],
    [500, null],
  );
}

/* ------------------------------------------------------------------ */
step("A transform that answers without the body cancels it");
{
  let pulled = 0;
  let cancelled = false;
  const app = new BunHttpAdapter(0, { logger: noopLogger });
  app.get("/feed", (_req: BunRequest, res: BunResponse) => {
    res.addResponseTransform({
      transform(response) {
        // A redaction: the stream is replaced, so it is cancelled.
        void response.body?.cancel();
        return new Response("redacted", { status: 200 });
      },
    });
    res.send(
      new ReadableStream<string>({
        async pull(controller) {
          pulled += 1;
          await sleep(5);
          controller.enqueue(`line ${pulled}\n`);
        },
        cancel() {
          cancelled = true;
        },
      }),
    );
  });
  const answer = await app.fetch("/feed");
  checkEqual("the client got the replacement", await answer.text(), "redacted");
  await sleep(50);
  check("and the stream was told to stop", cancelled, { pulled });
}

/* ------------------------------------------------------------------ */
step("An adapter of your own: applyErrorTransforms(request, response)");
{
  // A plain BunRouter, answered by a fetch handler written here: an error it
  // answers itself would otherwise go out unsigned.
  const router = new BunRouter();
  router.setLogger(noopLogger);
  router.use((_req: BunRequest, res: BunResponse, next: NextFunction) => {
    res.addResponseTransform(sign, { errors: true });
    next();
  });
  router.get("/broken", () => {
    throw new Error("the database is down");
  });

  async function serve(request: Request): Promise<Response> {
    try {
      return await router.fetch(request);
    } catch {
      // The Request it passed to router.fetch() finds the request's
      // transforms; one bunnery never served gets the answer back unchanged.
      const answer = new Response("Something went wrong", { status: 500 });
      return applyErrorTransforms(request, answer);
    }
  }

  const failed = await serve(new Request("http://localhost/broken"));
  check(
    "its own 500 is signed too",
    failed.status === 500 && failed.headers.has("x-signature"),
    Object.fromEntries(failed.headers),
  );
}

summary();
