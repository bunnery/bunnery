/**
 * Cookies and the HTTP cache: `ignoreCookies` on `cacheResponse()` and
 * `coalesceRequests()`, a cookie session cached per cookie value
 * (`varyBy: ["cookie"]`, or the answer's own `Vary: Cookie`), and
 * `coalesceRequests()` handing an answer with `Vary` only to followers that
 * send the leader's values.
 *
 * ```bash
 * bun 05-http/cookies.ts
 * ```
 *
 * - A request carrying only cookies in `ignoreCookies` (an analytics id, a
 *   consent flag) is stored, shared and coalesced like a cookie-less one.
 *   Any other cookie makes it a session: not stored, not coalesced, unless
 *   the key varies on the cookie.
 * - `varyBy: ["cookie"]`, or a response's `Vary: Cookie`, stores the answer
 *   once per cookie value, read without the ignored cookies.
 * - A bad `ignoreCookies` list is a `TypeError` when the middleware is
 *   built.
 */
import { BunRouter } from "@bunnery/common";
import { createCache, memoryDriver } from "@bunnery/cache";
import { cacheResponse, coalesceRequests } from "@bunnery/cache/http";
import { checkEqual, checkRejects, summary } from "../shared/check";
import { step, title } from "../shared/console";

title("Cookies and the HTTP cache");

const cache = createCache({
  driver: memoryDriver(),
  namespace: "cookies-example",
});
const IGNORED = ["cookie_consent", /^_ga/];
const runs = {
  home: 0,
  news: 0,
  account: 0,
  greeting: 0,
  report: 0,
  localized: 0,
};

const router = new BunRouter();
router.get(
  "/home",
  cacheResponse(cache, { ignoreCookies: IGNORED }),
  (_req, res) => {
    runs.home += 1;
    res.setHeader("cache-control", "max-age=60").send(`home ${runs.home}`);
  },
);
router.get(
  "/news",
  cacheResponse(cache, { ignoreCookies: IGNORED }),
  (_req, res) => {
    runs.news += 1;
    res.setHeader("cache-control", "max-age=60").send(`news ${runs.news}`);
  },
);
router.get(
  "/account",
  cacheResponse(cache, { varyBy: ["cookie"], ignoreCookies: IGNORED }),
  (req, res) => {
    runs.account += 1;
    res
      .setHeader("cache-control", "public, max-age=60")
      .send(
        `account of ${typeof req.cookies?.session === "string" ? req.cookies.session : "nobody"} (${runs.account})`,
      );
  },
);
router.get("/greeting", cacheResponse(cache), (req, res) => {
  runs.greeting += 1;
  res
    .setHeader("cache-control", "public, max-age=60")
    .setHeader("vary", "Cookie")
    .send(
      `hello ${typeof req.cookies?.name === "string" ? req.cookies.name : "stranger"} (${runs.greeting})`,
    );
});
router.get(
  "/report",
  coalesceRequests({ ignoreCookies: IGNORED }),
  async (_req, res) => {
    const run = ++runs.report;
    await Bun.sleep(60);
    res.send(`report ${run}`);
  },
);
router.get("/localized", coalesceRequests(), async (req, res) => {
  const run = ++runs.localized;
  await Bun.sleep(60);
  res
    .setHeader("vary", "Accept-Language")
    .send(`${req.headersObj.get("accept-language")} ${run}`);
});

const get = (path: string, headers: Record<string, string> = {}) =>
  router.fetch(path, { headers });
const xCache = async (path: string, headers?: Record<string, string>) => {
  const response = await get(path, headers);
  return [response.headers.get("x-cache"), await response.text()];
};

/* ------------------------------------------------------------------ */
step("cacheResponse({ ignoreCookies }): analytics cookies do not count");

checkEqual(
  "a consent cookie only: stored",
  await xCache("/home", { cookie: "cookie_consent=yes" }),
  ["MISS", "home 1"],
);
checkEqual(
  "_ga only: the same entry",
  await xCache("/home", { cookie: "_ga=GA1.2.3; _gid=7" }),
  ["HIT", "home 1"],
);
checkEqual("no cookie at all: the same entry", await xCache("/home"), [
  "HIT",
  "home 1",
]);
checkEqual(
  "a session cookie still reads what a cookie-less request stored",
  await xCache("/home", { cookie: "session=s-ada; _ga=GA1" }),
  ["HIT", "home 1"],
);
checkEqual(
  "but its own answer is not stored",
  await xCache("/news", { cookie: "session=s-ada; _ga=GA1" }),
  ["UNCACHEABLE", "news 1"],
);
checkEqual(
  "so the next request runs and stores",
  await xCache("/news", { cookie: "_ga=GA1" }),
  ["MISS", "news 2"],
);

/* ------------------------------------------------------------------ */
step('varyBy: ["cookie"]: a cookie session cached per cookie value');

checkEqual(
  "ada, first",
  await xCache("/account", { cookie: "session=s-ada" }),
  ["MISS", "account of s-ada (1)"],
);
checkEqual(
  "ada again, with an analytics cookie too",
  await xCache("/account", { cookie: "_ga=GA1; session=s-ada" }),
  ["HIT", "account of s-ada (1)"],
);
checkEqual(
  "bob: his own entry",
  await xCache("/account", { cookie: "session=s-bob" }),
  ["MISS", "account of s-bob (2)"],
);

/* ------------------------------------------------------------------ */
step("An answer's own Vary: Cookie, stored once per cookie value");

checkEqual("ada", await xCache("/greeting", { cookie: "name=ada" }), [
  "MISS",
  "hello ada (1)",
]);
checkEqual("ada again", await xCache("/greeting", { cookie: "name=ada" }), [
  "HIT",
  "hello ada (1)",
]);
checkEqual("bob", await xCache("/greeting", { cookie: "name=bob" }), [
  "MISS",
  "hello bob (2)",
]);

/* ------------------------------------------------------------------ */
step("coalesceRequests({ ignoreCookies }), and an answer with Vary");

const burst = (path: string, headers: Record<string, string>[]) =>
  Promise.all(
    headers.map(async (each) => await (await get(path, each)).text()),
  );
checkEqual(
  "only ignored cookies: coalesced into one run",
  await burst("/report", [
    {},
    { cookie: "_ga=1" },
    { cookie: "cookie_consent=no" },
  ]),
  ["report 1", "report 1", "report 1"],
);
const sessions = await burst("/report", [
  { cookie: "session=a" },
  { cookie: "session=b" },
]);
checkEqual("session cookies: each runs on its own", new Set(sessions).size, 2);

const localized = await burst("/localized", [
  { "accept-language": "fr" },
  { "accept-language": "fr" },
  { "accept-language": "de" },
]);
checkEqual(
  "Vary: Accept-Language goes only to followers with the leader's value",
  localized.slice(0, 2),
  ["fr 1", "fr 1"],
);
checkEqual("the other ran itself", localized[2].startsWith("de "), true);
checkEqual("two runs in all", runs.localized, 2);

/* ------------------------------------------------------------------ */
step("A bad list is a TypeError when the middleware is built");

await checkRejects(
  "a number in ignoreCookies",
  () => cacheResponse(cache, { ignoreCookies: [42 as never] }),
  { name: "TypeError" },
);
await checkRejects(
  "on coalesceRequests too",
  () => coalesceRequests({ ignoreCookies: "_ga" as never }),
  { name: "TypeError" },
);

await cache.close();
summary();
