/**
 * The `Content-Type` each way of answering writes, and the charset added to
 * it, the same through `fetch()` and a served request.
 *
 * ```bash
 * bun 05-response/content-types.ts
 * ```
 *
 * - `type()` and `set("Content-Type", t)` add a type's default charset when
 *   it names none, as Express does: `text/*`, `application/json` and the XML
 *   types get `utf-8`; an extension (`"html"`, `"json"`, `"png"`) is looked
 *   up. `setHeader()` writes the value as given.
 * - `set(fields)` sets each header of an object, as Express's
 *   `res.set(fields)`: its `Content-Type` completed the same way, an array
 *   giving the header several values. A `Content-Type` array is a
 *   `TypeError`, so a 500.
 * - `sendStatus()` sends the reason phrase as `text/plain; charset=utf-8`.
 * - `jsonp()` with a `?callback=` answers `text/javascript; charset=utf-8`
 *   with Express's sanitised wrapper; without one, JSON. Both carry
 *   `X-Content-Type-Options: nosniff`.
 * - A string body, empty too, is `text/plain;charset=utf-8`; `end()` with no
 *   body writes no type.
 */
import type { BunRequest, BunResponse } from "@bunnery/common";
import { BunHttpAdapter, noopLogger } from "@bunnery/common";
import { checkEqual, summary } from "../shared/check";
import { step, title } from "../shared/console";

title("Content-Type and its charset");

const app = new BunHttpAdapter(0, { logger: noopLogger });
app.get("/set-html", (_req: BunRequest, res: BunResponse) => {
  res.set("Content-Type", "html");
  res.send("<p>hello</p>");
});
app.get("/set-header", (_req: BunRequest, res: BunResponse) => {
  res.setHeader("Content-Type", "html");
  res.send("<p>hello</p>");
});
app.get("/set-fields", (_req: BunRequest, res: BunResponse) => {
  res.set({ "Content-Type": "html", "X-Ids": ["1", "2"] });
  res.send("<p>hello</p>");
});
app.get("/set-type-array", (_req: BunRequest, res: BunResponse) => {
  res.set("Content-Type", ["text/html", "text/plain"]);
  res.send("never sent");
});
app.get("/type-json", (_req: BunRequest, res: BunResponse) => {
  res.type("json");
  res.send('{"a":1}');
});
app.get("/type-xml", (_req: BunRequest, res: BunResponse) => {
  res.type("application/xml");
  res.send("<a/>");
});
app.get("/type-png", (_req: BunRequest, res: BunResponse) => {
  res.type("png");
  res.send(new Uint8Array([137, 80, 78, 71]));
});
app.get("/teapot", (_req: BunRequest, res: BunResponse) => {
  res.sendStatus(418);
});
app.get("/jsonp", (_req: BunRequest, res: BunResponse) => {
  res.jsonp({ a: 1 });
});
app.get("/empty", (_req: BunRequest, res: BunResponse) => {
  res.send("");
});
app.get("/end", (_req: BunRequest, res: BunResponse) => {
  void res.end();
});

const server = await app.listen(0, "127.0.0.1");

/** The answer to `path`, through `fetch()` and served; checked to agree. */
async function answer(path: string) {
  const read = async (res: Response) => ({
    status: res.status,
    type: res.headers.get("content-type"),
    nosniff: res.headers.get("x-content-type-options"),
    body: await res.text(),
  });
  const viaFetch = await read(await app.fetch(path));
  const served = await read(
    await fetch(`http://127.0.0.1:${server.port}${path}`),
  );
  checkEqual(`${path}: fetch() and a served request agree`, served, viaFetch);
  return viaFetch;
}

try {
  /* ---------------------------------------------------------------- */
  step("type() and set(): the default charset added, an extension looked up");

  checkEqual(
    'set("Content-Type", "html")',
    (await answer("/set-html")).type,
    "text/html; charset=utf-8",
  );
  checkEqual(
    'setHeader() writes "html" as given',
    (await answer("/set-header")).type,
    "html",
  );
  const fields = await app.fetch("/set-fields");
  checkEqual(
    "set({ ... }): each header set, the type completed",
    [fields.headers.get("content-type"), fields.headers.get("x-ids")],
    ["text/html; charset=utf-8", "1, 2"],
  );
  checkEqual(
    'set("Content-Type", [...]): a TypeError, so a 500',
    (await app.fetch("/set-type-array")).status,
    500,
  );
  checkEqual(
    'type("json")',
    (await answer("/type-json")).type,
    "application/json; charset=utf-8",
  );
  checkEqual(
    'type("application/xml")',
    (await answer("/type-xml")).type,
    "application/xml; charset=utf-8",
  );
  checkEqual(
    'type("png"): no charset for an image',
    (await answer("/type-png")).type,
    "image/png",
  );

  /* ---------------------------------------------------------------- */
  step("sendStatus() and jsonp()");

  const teapot = await answer("/teapot");
  checkEqual(
    "sendStatus(418): the reason phrase as text",
    [teapot.status, teapot.type, teapot.body],
    [418, "text/plain; charset=utf-8", "I'm a Teapot"],
  );

  const wrapped = await answer("/jsonp?callback=show");
  checkEqual(
    "jsonp() with ?callback=: JavaScript, sanitised, nosniff",
    [wrapped.type, wrapped.nosniff, wrapped.body],
    [
      "text/javascript; charset=utf-8",
      "nosniff",
      "/**/ typeof show === 'function' && show({\"a\":1});",
    ],
  );
  const bare = await answer("/jsonp");
  checkEqual(
    "jsonp() without one: JSON, still nosniff",
    [bare.type, bare.nosniff, bare.body],
    ["application/json; charset=utf-8", "nosniff", '{"a":1}'],
  );

  /* ---------------------------------------------------------------- */
  step("An empty body");

  checkEqual(
    'send(""): a string, so text',
    (await answer("/empty")).type,
    "text/plain;charset=utf-8",
  );
  checkEqual("end(): no body, no type", (await answer("/end")).type, null);
} finally {
  await app.close();
}

summary();
