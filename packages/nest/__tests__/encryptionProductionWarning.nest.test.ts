/**
 * `@Encrypted({ required: false })` goes through `encryptedRoute()` of
 * @bunnery/encryption, which warns once while `NODE_ENV` is `production`: the
 * module builds every route's middleware as the application starts, so the
 * warning is logged then, once for the module's decryptor, before any request,
 * through Nest's logger: the application's, not the console.
 *
 * `reflect-metadata` is imported last per the import-sort rule. No top-level
 * `await`: it perturbs decorator metadata in other gateway test files.
 */
import type { LoggerService } from "@nestjs/common";
import process from "node:process";
import { Body, Controller, Post } from "@nestjs/common";
import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { Encrypted, EncryptionModule } from "../lib/encryption";
import { closeAll, KEYS, moduleWith, start } from "./encryptionFixtures";
import "reflect-metadata";

/** The warning's text. */
const WARNING =
  "encryptedRoute(): required is false while NODE_ENV is production, so requests that are not encrypted are accepted and answered in plain text. Set required: true once every client encrypts";

const before = process.env.NODE_ENV;
/** What the application's logger was given: level, message and context. */
let logged: [level: string, message: unknown, context: unknown][];
/** The application's logger. */
let logger: LoggerService;
let warn: ReturnType<typeof spyOn<Console, "warn">>;
beforeEach(() => {
  logged = [];
  const at =
    (level: string) =>
    (message: unknown, ...rest: unknown[]) =>
      logged.push([level, message, rest.at(-1)]);
  logger = {
    log: at("log"),
    error: at("error"),
    warn: at("warn"),
    debug: at("debug"),
    verbose: at("verbose"),
  };
  warn = spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(async () => {
  warn.mockRestore();
  if (before === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = before;
  await closeAll();
});

/** The warnings about plain requests the application's logger was given. */
const warnings = (): unknown[] =>
  logged.filter(([, message]) => message === WARNING);

/** {@link start}, with the application's logger. */
const startLogged = (module: new () => object) =>
  start(module, { create: { logger } });

@Controller("notes")
@Encrypted({ required: false })
class NotesController {
  @Post()
  add(@Body() body: unknown) {
    return body;
  }

  @Post("other")
  other(@Body() body: unknown) {
    return body;
  }
}

@Controller("strict")
@Encrypted()
class StrictController {
  @Post()
  add(@Body() body: unknown) {
    return body;
  }
}

describe("@Encrypted({ required: false }) in production", () => {
  it("warns once, as the application starts", async () => {
    process.env.NODE_ENV = "production";
    await startLogged(moduleWith({ controllers: [NotesController] }));
    expect(warnings()).toEqual([["warn", WARNING, "bun-encryption"]]);
    // Not the console: the application's logger is where it goes.
    expect(warn).not.toHaveBeenCalled();
  });

  it("warns once for the module's required: false too", async () => {
    process.env.NODE_ENV = "production";
    await startLogged(
      moduleWith(
        { controllers: [StrictController] },
        EncryptionModule.forRoot({ keys: KEYS.privateKey, required: false }),
      ),
    );
    expect(warnings()).toHaveLength(1);
  });

  it("does not warn where every route requires encryption, nor outside production", async () => {
    process.env.NODE_ENV = "production";
    await startLogged(moduleWith({ controllers: [StrictController] }));
    process.env.NODE_ENV = "development";
    await startLogged(moduleWith({ controllers: [NotesController] }));
    expect(warnings()).toEqual([]);
    // Control: the same logger gets it once production says so.
    process.env.NODE_ENV = "production";
    await startLogged(moduleWith({ controllers: [NotesController] }));
    expect(warnings()).toHaveLength(1);
  });
});
