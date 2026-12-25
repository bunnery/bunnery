/**
 * `EncryptionModule`'s options in a Nest app: `forRootAsync()` taking the
 * keys from the app's own provider, `DECRYPTOR` in a factory's `inject`,
 * `path` behind a proxy that changes the path, the route options
 * `replay: false` and `required: false` (and its warning in production),
 * two key sets in one app with `global: false`, and an `@Encrypted()` the
 * app refuses at start-up. Each step is asserted.
 *
 * ```bash
 * bun 16-encryption/module-options.ts   # from examples/nest
 * ```
 *
 * - `forRootAsync()`'s factory runs once, while Nest builds the app.
 * - Each option is looked for on the handler, then its controller, then the
 *   module: `@Encrypted({ replay: false })` turns off the module's replay
 *   store for one route.
 * - `required: false` while `NODE_ENV` is `production` logs one warning as
 *   the app starts, through Nest's logger.
 * - `path`: the client encrypts for the address it calls. When a proxy
 *   changes it, the module says what the client called.
 * - Run it from `examples/nest`: Bun reads the decorator options from the
 *   working directory's `tsconfig.json` (oven-sh/bun#28605).
 */
import type { INestApplication, LoggerService, Type } from "@nestjs/common";
import { createEncryptor, encryptedFetch } from "@bunnery/encryption";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import process from "node:process";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";
import { OptionsAppModule } from "./modules/app/options-app.module";
import { TeamsAppModule } from "./modules/app/teams-app.module";
import { KEY_PAIRS, KeysService } from "./modules/keys/keys.service";
import { MisplacedModule } from "./modules/misplaced/misplaced.module";

title("EncryptionModule's options");

/** What Nest's logger was told at `warn`. */
const warnings: string[] = [];

/** A logger that keeps the warnings, and drops the rest. */
const logger: LoggerService = {
  log: () => {},
  error: () => {},
  warn: (message: unknown) => {
    warnings.push(String(message));
  },
};

/** Starts `module` on port 0 with `logger`. */
async function start(
  module: Type,
): Promise<{ app: INestApplication; url: string }> {
  const adapter = new BunHttpAdapter(0);
  const app = await NestFactory.create(module, adapter, { logger });
  await app.listen(0);
  return { app, url: `http://127.0.0.1:${adapter.listeningPort}` };
}

/** A JSON `POST` of `{ text }`. */
const note = (text: string): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ text }),
});

/* ------------------------------------------------------------------ */
step("forRootAsync(), path behind a proxy, and DECRYPTOR in a factory");

// The warning for `required: false` is given only in production.
const nodeEnv = process.env.NODE_ENV;
process.env.NODE_ENV = "production";
const options = await start(OptionsAppModule);
if (nodeEnv === undefined) delete process.env.NODE_ENV;
else process.env.NODE_ENV = nodeEnv;

/** The requests the proxy passed on, and one to send again. */
let lastRequest: { path: string; init: RequestInit } | undefined;
/** A proxy in front of the app that takes `/shop` off every path, as a gateway might. */
const proxy = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(request) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/^\/shop/, "") + url.search;
    const init: RequestInit = {
      method: request.method,
      headers: request.headers,
      body: request.method === "GET" ? undefined : await request.arrayBuffer(),
    };
    lastRequest = { path, init };
    return fetch(`${options.url}${path}`, init);
  },
});
const shop = `http://127.0.0.1:${proxy.port}/shop`;
const secureFetch = encryptedFetch(
  createEncryptor({ publicKeys: KEY_PAIRS.main.publicKey }),
);
/** Sends the request the proxy passed on last once more, as a copy would be. */
const resend = async () =>
  await fetch(`${options.url}${lastRequest!.path}`, lastRequest!.init);

try {
  checkEqual(
    "the factory ran once, with the app's own provider",
    options.app.get(KeysService).reads,
    1,
  );
  const saved = await secureFetch(`${shop}/notes`, note("marker note"));
  checkEqual(
    "the client called /shop/notes, the app got /notes: opened",
    [saved.status, await saved.json()],
    [201, { saved: "marker note" }],
  );
  const direct = await encryptedFetch(
    createEncryptor({ publicKeys: KEY_PAIRS.main.publicKey }),
  )(`${options.url}/notes`, note("marker note"));
  const directCode = ((await direct.json()) as { code?: string }).code;
  checkEqual(
    "sealed for /notes, sent past the proxy: 400 WRONG_ROUTE, since path() says /shop/notes",
    [direct.status, directCode],
    [400, "WRONG_ROUTE"],
  );
  const opened = (await (await fetch(`${shop}/notes/opened`)).json()) as {
    opened: number;
  };
  check(
    "a provider built with inject: [DECRYPTOR] reads the keys' stats()",
    opened.opened >= 1,
    opened,
  );

  /* ---------------------------------------------------------------- */
  step("Route options over the module's: replay: false, required: false");

  await secureFetch(`${shop}/notes`, note("once"));
  const copy = await resend();
  checkEqual(
    "the module's replay store refuses a copy",
    [copy.status, ((await copy.json()) as { code: string }).code],
    [409, "REPLAYED"],
  );
  await secureFetch(`${shop}/notes/copyable`, note("twice"));
  const copyable = await resend();
  checkEqual(
    "@Encrypted({ replay: false }): the copy runs again",
    copyable.status,
    201,
  );

  const plain = await fetch(`${shop}/notes/optional`, note("in plain text"));
  checkEqual(
    "@Encrypted({ required: false }): a plain request is let through",
    [plain.status, await plain.json()],
    [201, { saved: "in plain text" }],
  );
  const sealed = await secureFetch(`${shop}/notes/optional`, note("sealed"));
  checkEqual(
    "and an encrypted one still opened",
    [sealed.status, sealed.encrypted, await sealed.json()],
    [201, true, { saved: "sealed" }],
  );
  const strict = await fetch(`${shop}/notes`, note("in plain text"));
  checkEqual(
    "the module's routes still refuse plain text",
    [strict.status, ((await strict.json()) as { code: string }).code],
    [415, "ENCRYPTION_REQUIRED"],
  );
  const warned = warnings.filter((line) =>
    line.includes("required is false while NODE_ENV is production"),
  );
  show("Nest's logger was warned", warned);
  checkEqual(
    "required: false in production: one warning as the app started",
    warned.length,
    1,
  );
} finally {
  await proxy.stop(true);
  await options.app.close();
}

/* ------------------------------------------------------------------ */
step("Two key sets in one app: global: false");

const teams = await start(TeamsAppModule);
try {
  const forA = encryptedFetch(
    createEncryptor({ publicKeys: KEY_PAIRS.teamA.publicKey }),
  );
  const forB = encryptedFetch(
    createEncryptor({ publicKeys: KEY_PAIRS.teamB.publicKey }),
  );
  checkEqual(
    "team A's key opens team A's route",
    await (await forA(`${teams.url}/team-a`, note("a"))).json(),
    { team: "a", text: "a" },
  );
  checkEqual(
    "team B's key opens team B's route",
    await (await forB(`${teams.url}/team-b`, note("b"))).json(),
    { team: "b", text: "b" },
  );
  const crossed = await forA(`${teams.url}/team-b`, note("a for b"));
  const crossedCode = ((await crossed.json()) as { code?: string }).code;
  checkEqual(
    "team A's key on team B's route: 422 UNKNOWN_KEY, team B's module has only its own",
    [crossed.status, crossedCode],
    [422, "UNKNOWN_KEY"],
  );
} finally {
  await teams.app.close();
}

/* ------------------------------------------------------------------ */
step("Refused at start-up: @Encrypted() on a provider that is no gateway");

let refusal: unknown;
try {
  const app = await NestFactory.create(MisplacedModule, new BunHttpAdapter(0), {
    logger: false,
    abortOnError: false,
  });
  await app.init();
  await app.close();
} catch (error) {
  refusal = error;
}
const name = refusal instanceof Error ? refusal.name : String(refusal);
const message = refusal instanceof Error ? refusal.message : "";
show("the refusal", message);
checkEqual("a ConfigError", name, "ConfigError");
check("naming the class", message.includes("MisplacedService"), message);

summary();
