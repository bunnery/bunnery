/**
 * Whole requests and their replies. `encryptedFetch()` is a `fetch` that
 * encrypts the body and opens the reply; `encryptedRoute()` is the middleware
 * at the other end. The page's code and the handlers stay as they were.
 *
 * ```bash
 * bun 03-requests/basics.ts
 * ```
 *
 * - The same handlers are served twice here, under `/plain` and under `/api`,
 *   so that one page can send the same thing both ways.
 * - **The address, the headers and the cookies stay readable**, the query
 *   too. So what is private goes in the body.
 * - The method, the path, the query and the status are sealed as well, and
 *   compared: changing one on the way is an error. Headers are not.
 * - `response.encrypted` says whether your server wrote the reply. A
 *   successful reply in plain text is refused (`errors.ts`).
 */
import { BunRouter, validate } from "@bunnery/common";
import { createEncryptor, encryptedFetch } from "@bunnery/encryption";
import { encryptedRoute } from "@bunnery/encryption/http";
import { z } from "zod";
import { createApp, decryptor, json, keys, serve } from "../shared/app";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("Whole requests and replies");

/* The server ------------------------------------------------------- */

const Answers = z.object({ allergies: z.string().min(2) });

/** Ordinary routes: they know nothing of the encryption. */
const routes = new BunRouter();
routes.post("/answers", validate({ body: Answers }), (req, res) => {
  res.status(201).json({ saved: req.body.allergies });
});
routes.get("/answers", (_req, res) => {
  res.json({ allergies: "marker-of-a-reply" });
});
routes.post("/echo", (req, res) => {
  // What arrived, as the handler sees it.
  const { body } = req as { body: unknown };
  res.json({
    type: req.get("content-type")?.split(";")[0],
    body: body instanceof Uint8Array ? [...body] : body,
  });
});

const app = createApp();
app.use("/plain", routes);
app.use("/api", encryptedRoute(decryptor), routes); // every route under /api
const { proxy, close } = await serve(app);

/* The page --------------------------------------------------------- */

const secureFetch = encryptedFetch(
  createEncryptor({ publicKeys: keys.publicKey }),
);

try {
  /* ---------------------------------------------------------------- */
  step("The same request, plain and encrypted");

  const body = { allergies: "marker-peanuts" };
  const plain = await fetch(`${proxy.url}/plain/answers`, json(body));
  checkEqual("plain: the server answers", await plain.json(), {
    saved: "marker-peanuts",
  });
  check("the proxy read it", proxy.saw("marker-peanuts"));
  show("what the proxy has", proxy.sample("server"));
  proxy.clear();

  const sealed = await secureFetch(`${proxy.url}/api/answers`, json(body));
  checkEqual("encrypted: the same status", sealed.status, 201);
  checkEqual("and the same reply", await sealed.json(), {
    saved: "marker-peanuts",
  });
  check("the proxy did not read it, in either direction", !proxy.saw("marker"));
  show("what the proxy has", proxy.sample("server"));
  checkEqual("the reply says it was encrypted", sealed.encrypted, true);

  /* ---------------------------------------------------------------- */
  step("A GET has no body, and its reply is encrypted too");

  proxy.clear();
  await fetch(`${proxy.url}/plain/answers`);
  check("plain: the proxy read the reply", proxy.saw("marker-of-a-reply"));
  proxy.clear();
  const read = await secureFetch(`${proxy.url}/api/answers`);
  checkEqual("encrypted: the page reads it", await read.json(), {
    allergies: "marker-of-a-reply",
  });
  check("the proxy does not", !proxy.saw("marker-of-a-reply"));

  /* ---------------------------------------------------------------- */
  step("Whatever fetch sends: a form, bytes");

  const form = await secureFetch(`${proxy.url}/api/echo`, {
    method: "POST",
    body: new URLSearchParams({ city: "London" }),
  });
  checkEqual("the handler sees an ordinary form", await form.json(), {
    type: "application/x-www-form-urlencoded",
    body: { city: "London" },
  });
  const bytes = await secureFetch(`${proxy.url}/api/echo`, {
    method: "POST",
    headers: { "content-type": "application/octet-stream" },
    body: new Uint8Array([1, 2, 255]),
  });
  checkEqual("and the bytes that were sent", await bytes.json(), {
    type: "application/octet-stream",
    body: [1, 2, 255],
  });

  /* ---------------------------------------------------------------- */
  step("What stays readable");

  proxy.clear();
  await secureFetch(`${proxy.url}/api/answers?note=marker-in-the-query`, {
    headers: { authorization: "Bearer marker-in-a-header" },
  });
  check("the query", proxy.saw("marker-in-the-query"));
  check("and the headers", proxy.saw("marker-in-a-header"));
} finally {
  await close();
}

summary();
