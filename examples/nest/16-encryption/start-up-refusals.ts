/**
 * What `@Encrypted()` refuses at start-up, each with a `ConfigError` that
 * names the class (and the method), while the app is created or initialised.
 *
 * ```bash
 * bun 16-encryption/start-up-refusals.ts
 * ```
 *
 * - `@Encrypted()` on one `@SubscribeMessage()` method: a connection is
 *   encrypted as a whole, so the decorator goes on the gateway.
 * - Two gateways on one path, only one encrypted: gateways on a path share
 *   their connections, so all are encrypted or none.
 * - A route's option (`maxBytes`) on a gateway.
 * - An app with encrypted routes that is not served by `BunHttpAdapter`
 *   (here Nest's Express adapter).
 * - The control: the same gateways one at a time, each on a path of its own,
 *   start.
 */
import type { Type } from "@nestjs/common";
import { generateEncryptionKeys } from "@bunnery/encryption/server";
import { BunHttpAdapter } from "@bunnery/nest";
import { NestFactory } from "@nestjs/core";
import { ExpressAdapter } from "@nestjs/platform-express";
import { check, checkEqual, summary } from "../shared/check";
import { step, title } from "../shared/console";
import { SealedOrdersController } from "./modules/refused/refused.controller";
import {
  OneHandlerGateway,
  PlainSharedGateway,
  RouteOptionGateway,
  SealedSharedGateway,
} from "./modules/refused/refused.gateway";
import { RefusedModule } from "./modules/refused/refused.module";
import "reflect-metadata";

title("What @Encrypted() refuses at start-up");

const keys = generateEncryptionKeys();

/** Starts an app over `gateways` or `controllers`; answers the error, or `undefined` when it starts. */
async function start(
  parts: { gateways?: Type[]; controllers?: Type[] },
  adapter: "bun" | "express" = "bun",
): Promise<Error | undefined> {
  let app: Awaited<ReturnType<typeof NestFactory.create>> | undefined;
  try {
    if (adapter === "bun") {
      const bun = new BunHttpAdapter(0);
      app = await NestFactory.create(
        RefusedModule.forRoot({ keys: keys.privateKey, ...parts }),
        bun,
        { logger: false, abortOnError: false },
      );
      app.useWebSocketAdapter(bun.webSocketAdapter);
    } else {
      app = await NestFactory.create(
        RefusedModule.forRoot({ keys: keys.privateKey, ...parts }),
        new ExpressAdapter(),
        { logger: false, abortOnError: false },
      );
    }
    await app.init();
    return undefined;
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  } finally {
    await app?.close().catch(() => undefined);
  }
}

/** Checks that `error` is a `ConfigError` whose message holds each of `names`. */
function refused(label: string, error: Error | undefined, names: string[]) {
  checkEqual(`${label}: a ConfigError`, error?.name, "ConfigError");
  check(
    `naming ${names.join(" and ")}`,
    names.every((name) => error?.message.includes(name) === true),
    error?.message,
  );
}

/* ------------------------------------------------------------------ */
step("@Encrypted() on one message handler");

refused(
  "OneHandlerGateway.say",
  await start({ gateways: [OneHandlerGateway] }),
  ["OneHandlerGateway", "say"],
);

/* ------------------------------------------------------------------ */
step("Two gateways on one path, only one encrypted");

refused(
  "/shared",
  await start({ gateways: [PlainSharedGateway, SealedSharedGateway] }),
  ["PlainSharedGateway", "SealedSharedGateway"],
);

/* ------------------------------------------------------------------ */
step("A route's option on a gateway");

refused(
  "@Encrypted({ maxBytes }) on RouteOptionGateway",
  await start({ gateways: [RouteOptionGateway] }),
  ["RouteOptionGateway", "maxBytes"],
);

/* ------------------------------------------------------------------ */
step("Encrypted routes on another HTTP adapter");

refused(
  "SealedOrdersController on Express",
  await start({ controllers: [SealedOrdersController] }, "express"),
  ["BunHttpAdapter"],
);

/* ------------------------------------------------------------------ */
step("The control: each on its own, on BunHttpAdapter");

checkEqual(
  "the plain gateway starts",
  await start({ gateways: [PlainSharedGateway] }),
  undefined,
);
checkEqual(
  "the encrypted gateway starts",
  await start({ gateways: [SealedSharedGateway] }),
  undefined,
);
checkEqual(
  "the encrypted controller starts",
  await start({ controllers: [SealedOrdersController] }),
  undefined,
);

summary();
