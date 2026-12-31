/**
 * Where the adapter listens, its development mode, the `native` response an
 * `addBeforeWriteHook` sees, and XML that does not parse.
 *
 * ```bash
 * bun 02-http-adapter/listen-and-bodies.ts   # from examples/nest
 * ```
 *
 * - `app.listen(port)` with no hostname binds `127.0.0.1`. In a process that
 *   looks like it runs in a container (`/.dockerenv` or `/run/.containerenv`
 *   exists, or `KUBERNETES_SERVICE_HOST` is set, as here) the adapter logs one
 *   line saying so, once per process. `listen(port, "0.0.0.0")` binds every
 *   interface and logs nothing.
 * - `Bun.serve`'s development mode is off unless the adapter's `server`
 *   option turns it on.
 * - For a `Response` a route sends, the hook's `body` is
 *   `{ kind: "response", value: native }`. A header the hook sets in place is
 *   written, and the route's own `Response` is never changed.
 * - XML that does not parse (cut off inside a start tag, or no element at
 *   all) is refused with a `400` before the route; on Express it would reach
 *   the route. Elements left open at the end are closed there, not refused.
 * - HTTPS from Nest's own `httpsOptions`, as on `@nestjs/platform-express`,
 *   or from the adapter's `server: { tls }`, and `app.getUrl()` saying
 *   `https://` (on Nest 12.3 and later for `server: { tls }`; earlier Nest
 *   reads `httpsOptions` alone). What `Bun.serve` cannot take (`pfx`,
 *   `ciphers`, …), or both at once, is a `ConfigError` from `app.listen()`.
 */
import type { BunRequest, BunResponse } from "@bunnery/common";
import type { BunBeforeWriteContext } from "@bunnery/nest";
import { Buffer } from "node:buffer";
import process from "node:process";
import { testCa } from "@bunnery/common/mtls/testing";
import { BunHttpAdapter } from "@bunnery/nest";
import {
  Body,
  Controller,
  Get,
  Logger,
  Module,
  Post,
  Req,
  Res,
} from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import "reflect-metadata";

title("Listening, development mode, a native response and XML");

/** The responses the route sent, to look at after the hook ran. */
const sent: Response[] = [];
/** How many XML bodies reached the route. */
let xmlReached = 0;

@Controller()
class ShopController {
  /** Sends a `Response` of its own. */
  @Get("native")
  native(@Res() res: BunResponse) {
    const response = new Response("from the route", {
      headers: { "content-type": "text/plain" },
    });
    sent.push(response);
    res.send(response);
  }

  /** Takes an XML body. */
  @Post("orders")
  order(@Req() req: BunRequest, @Body() body: unknown) {
    xmlReached++;
    return { type: req.get("content-type"), parsed: body !== undefined };
  }
}

@Module({ controllers: [ShopController] })
class AppModule {}

/** A Nest logger that keeps what it logs. */
class KeptLogger extends Logger {
  /** The lines logged with `log()`. */
  readonly lines: string[] = [];

  override log(message: unknown): void {
    this.lines.push(String(message));
  }
}

/** An app on a new adapter; answers both. */
async function create(logger = new KeptLogger()) {
  const adapter = new BunHttpAdapter(0, { logger });
  const app = await NestFactory.create(AppModule, adapter, { logger: false });
  return { app, adapter, logger };
}

/* ------------------------------------------------------------------ */
step("listen() with no hostname, in a process that looks containerised");

process.env.KUBERNETES_SERVICE_HOST = "10.96.0.1"; // as Kubernetes sets it
const first = await create();
await first.app.listen(0);
show("the line it logged", first.logger.lines[0]);
checkEqual("it bound 127.0.0.1", first.adapter.server?.hostname, "127.0.0.1");
check(
  'and logged one line naming listen(port, "0.0.0.0")',
  first.logger.lines.length === 1 &&
    first.logger.lines[0]?.includes('"0.0.0.0"') === true,
  first.logger.lines,
);

const second = await create();
await second.app.listen(0);
checkEqual(
  "a second app in the process logs nothing: once per process",
  second.logger.lines,
  [],
);

const everywhere = await create();
await everywhere.app.listen(0, "0.0.0.0");
checkEqual(
  'listen(0, "0.0.0.0") binds every interface',
  everywhere.adapter.server?.hostname,
  "0.0.0.0",
);
checkEqual("and logs nothing", everywhere.logger.lines, []);
delete process.env.KUBERNETES_SERVICE_HOST;

/* ------------------------------------------------------------------ */
step("Development mode is off by default");

checkEqual("server.development", first.adapter.server?.development, false);
await Promise.all([second.app.close(), everywhere.app.close()]);

/* ------------------------------------------------------------------ */
step("addBeforeWriteHook and a Response the route sent");

const adapter = first.adapter;
/** What the hook saw. */
const seen: { kind: string; isNative: boolean }[] = [];
const removeHook = adapter.addBeforeWriteHook(
  (context: BunBeforeWriteContext) => {
    if (context.body.kind !== "response") return;
    seen.push({
      kind: context.body.kind,
      isNative: context.body.value === context.native,
    });
    context.headers.set("x-checked", "yes");
  },
);
const answer = await adapter.fetch("/native");
checkEqual(
  "the client gets the route's body",
  await answer.text(),
  "from the route",
);
checkEqual(
  "with the header the hook set in place",
  answer.headers.get("x-checked"),
  "yes",
);
checkEqual("the hook saw it as its native Response", seen, [
  { kind: "response", isNative: true },
]);
checkEqual(
  "the route's own Response is unchanged",
  sent[0]?.headers.get("x-checked"),
  null,
);
removeHook();

/* ------------------------------------------------------------------ */
step("XML that does not parse: 400 before the route");

const xml = (body: string) =>
  adapter.fetch("/orders", {
    method: "POST",
    headers: { "content-type": "application/xml" },
    body,
  });
const good = await xml("<order><sku>tea</sku></order>");
checkEqual(
  "well-formed XML reaches the route",
  [good.status, xmlReached],
  [201, 1],
);
// What does not parse: text that ends inside a start tag, or holds no
// element at all. The parser is forgiving otherwise: it closes the elements
// still open at the end.
const cut = await xml('<order><sku id="1');
show("the refusal", await cut.clone().text());
checkEqual(
  "cut off inside a start tag: 400, the route never ran",
  [cut.status, xmlReached],
  [400, 1],
);
const none = await xml("not xml at all");
checkEqual("no element at all: 400", [none.status, xmlReached], [400, 1]);
const open = await xml("<order><sku>tea");
checkEqual(
  "elements left open are closed at the end: it reaches the route",
  [open.status, xmlReached],
  [201, 2],
);

/* ------------------------------------------------------------------ */
step("HTTPS: Nest's httpsOptions, or the adapter's server: { tls }");

const ca = testCa({ name: "Example CA" });
const certificate = ca.server(); // for localhost and 127.0.0.1
/** A GET of /native on `url` over TLS, trusting the example CA. */
const overTls = async (url: string) =>
  (await fetch(`${url}/native`, { tls: { ca: ca.cert } })).text();
try {
  const viaNest = await NestFactory.create(AppModule, new BunHttpAdapter(), {
    logger: false,
    httpsOptions: { key: certificate.key, cert: certificate.cert },
  });
  await viaNest.listen(0);
  const nestUrl = await viaNest.getUrl();
  show("httpsOptions: app.getUrl()", nestUrl);
  checkEqual(
    "httpsOptions serves HTTPS, and getUrl() says so",
    [nestUrl.startsWith("https://"), await overTls(nestUrl)],
    [true, "from the route"],
  );
  await viaNest.close();

  const viaAdapter = await NestFactory.create(
    AppModule,
    new BunHttpAdapter(0, {
      server: { tls: { key: certificate.key, cert: certificate.cert } },
    }),
    { logger: false },
  );
  await viaAdapter.listen(0);
  const adapterUrl = await viaAdapter.getUrl();
  show("server: { tls }: app.getUrl()", adapterUrl);
  // Nest 12.3 and later ask the server for getUrl()'s scheme; 11.x and 12
  // before 12.3 read httpsOptions alone, so there it stays http://.
  const nestVersion = (
    (await import("@nestjs/core/package.json", { with: { type: "json" } }))
      .default as { version: string }
  ).version;
  const readsServer = Bun.semver.satisfies(nestVersion, ">=12.3.0");
  checkEqual(
    `server: { tls } serves HTTPS; getUrl() says ${readsServer ? "https" : "http"} on Nest ${nestVersion}`,
    [
      adapterUrl.startsWith("https://"),
      await overTls(`https://127.0.0.1:${new URL(adapterUrl).port}`),
    ],
    [readsServer, "from the route"],
  );
  await viaAdapter.close();

  const refused = await NestFactory.create(AppModule, new BunHttpAdapter(), {
    logger: false,
    httpsOptions: {
      pfx: Buffer.from("a PKCS#12 bundle"),
      passphrase: "change-me",
    },
  });
  const why = await refused.listen(0).then(
    () => "listening",
    (error: unknown) => (error as Error).message,
  );
  show("httpsOptions with pfx", why);
  check(
    "what Bun.serve cannot take is refused, naming server: { tls }",
    why.startsWith("httpsOptions: pfx cannot be passed to Bun.serve") &&
      why.includes("server: { tls }"),
    why,
  );
  await refused.close();
} finally {
  ca.cleanup();
}

await first.app.close();
summary();
