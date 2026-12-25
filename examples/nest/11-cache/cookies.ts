/**
 * Cookies and `BunCacheInterceptor`: `with({ ignoreCookies })` caches a
 * request carrying only analytics cookies like a cookie-less one, a cookie
 * session is cached per cookie value under `varyBy: ["cookie"]` or the
 * answer's own `Vary: Cookie`, and any other cookie keeps an answer out of
 * the shared cache. Each step is asserted.
 *
 * ```bash
 * bun 11-cache/cookies.ts   # from examples/nest
 * ```
 *
 * - **A cookie makes a request a session** (RFC 9111 §3.5): its answer is
 *   not stored (`X-Cache: UNCACHEABLE`), though it still reads what a
 *   cookie-less request stored. The cookies named in `ignoreCookies` do not
 *   count.
 * - **`varyBy: ["cookie"]`**, or `@Header("Vary", "Cookie")`, stores the
 *   answer once per cookie value, read without the ignored cookies.
 * - **A bad `ignoreCookies` list** is a `TypeError` when
 *   `BunCacheInterceptor.with()` makes the class.
 * - A miss answers first and stores afterwards, so each request that should
 *   hit waits for the cache's `set` event first.
 * - Run it from `examples/nest`: Bun reads the decorator options from the
 *   working directory's `tsconfig.json` (oven-sh/bun#28605).
 */
import type { Cache } from "@bunnery/cache";
import { BunHttpAdapter } from "@bunnery/nest";
import { BUN_CACHE, BunCacheInterceptor } from "@bunnery/nest/cache";
import { NestFactory } from "@nestjs/core";
import { check, checkEqual, summary } from "../shared/check";
import { step, title } from "../shared/console";
import { CookiesAppModule } from "./modules/app/cookies-app.module";

title("Cookies and BunCacheInterceptor");

const adapter = new BunHttpAdapter(0);
const app = await NestFactory.create(CookiesAppModule, adapter, {
  logger: false,
});
await app.listen(0);
const cache = app.get<Cache>(BUN_CACHE);

/** `GET path` with `cookie` (none: no header): its `X-Cache` and body. */
async function get(
  path: string,
  cookie?: string,
): Promise<[string | null, unknown]> {
  const response = await adapter.fetch(`http://localhost${path}`, {
    headers: cookie === undefined ? {} : { cookie },
  });
  return [response.headers.get("x-cache"), await response.json()];
}

/** `GET path` that should be stored: waits for the cache's write before answering. */
async function stored(
  path: string,
  cookie?: string,
): Promise<[string | null, unknown]> {
  const written = new Promise<void>((resolve) => {
    const off = cache.on("set", () => {
      off();
      resolve();
    });
  });
  const answer = await get(path, cookie);
  await Promise.race([written, Bun.sleep(2_000)]);
  return answer;
}

try {
  /* ---------------------------------------------------------------- */
  step("with({ ignoreCookies }): analytics cookies do not count");

  checkEqual(
    "a consent cookie only: stored",
    await stored("/pages/home", "cookie_consent=yes"),
    ["MISS", { run: 1 }],
  );
  checkEqual(
    "_ga only: the same entry",
    await get("/pages/home", "_ga=GA1.2.3; _gid=7"),
    ["HIT", { run: 1 }],
  );
  checkEqual("no cookie: the same entry", await get("/pages/home"), [
    "HIT",
    { run: 1 },
  ]);
  checkEqual(
    "a session cookie still reads what was stored",
    await get("/pages/home", "session=s-ada; _ga=GA1"),
    ["HIT", { run: 1 }],
  );
  checkEqual(
    "but its own answer is not stored",
    await get("/pages/news", "session=s-ada"),
    ["UNCACHEABLE", { run: 1 }],
  );
  checkEqual(
    "so the next request runs, and stores",
    await stored("/pages/news", "_ga=GA1"),
    ["MISS", { run: 2 }],
  );

  /* ---------------------------------------------------------------- */
  step('varyBy: ["cookie"]: a session cached per cookie value');

  checkEqual("ada, first", await stored("/account", "session=s-ada"), [
    "MISS",
    { for: "s-ada", run: 1 },
  ]);
  checkEqual(
    "ada again, with an analytics cookie too",
    await get("/account", "_ga=GA1; session=s-ada"),
    ["HIT", { for: "s-ada", run: 1 }],
  );
  checkEqual("bob: his own entry", await stored("/account", "session=s-bob"), [
    "MISS",
    { for: "s-bob", run: 2 },
  ]);

  /* ---------------------------------------------------------------- */
  step('@Header("Vary", "Cookie"): stored once per cookie value');

  checkEqual("ada", await stored("/greeting", "name=ada"), [
    "MISS",
    { for: "ada", run: 1 },
  ]);
  checkEqual("ada again", await get("/greeting", "name=ada"), [
    "HIT",
    { for: "ada", run: 1 },
  ]);
  checkEqual("bob", await stored("/greeting", "name=bob"), [
    "MISS",
    { for: "bob", run: 2 },
  ]);
} finally {
  await app.close();
}

/* ------------------------------------------------------------------ */
step("A bad ignoreCookies list");

let refusal = "";
try {
  BunCacheInterceptor.with({ ignoreCookies: [42 as unknown as string] });
} catch (error) {
  refusal =
    error instanceof TypeError ? `TypeError: ${error.message}` : String(error);
}
check(
  "a TypeError when the class is made, naming ignoreCookies",
  refusal.startsWith("TypeError") && refusal.includes("ignoreCookies"),
  refusal,
);

summary();
