/**
 * `@Encrypted({ required: false })` goes through `encryptedRoute()` of
 * @bunnery/encryption, which warns once while `NODE_ENV` is `production`: the
 * module builds every route's middleware as the application starts, so the
 * warning is logged then, once for the module's decryptor, before any request.
 *
 * `reflect-metadata` is imported last per the import-sort rule. No top-level
 * `await`: it perturbs decorator metadata in other gateway test files.
 */
import process from "node:process";
import { Body, Controller, Post } from "@nestjs/common";
import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { Encrypted, EncryptionModule } from "../lib/encryption";
import { closeAll, KEYS, moduleWith, start } from "./encryptionFixtures";
import "reflect-metadata";

/** The warning's text, after its time and level. */
const WARNING =
  "[bun-encryption] encryptedRoute(): required is false while NODE_ENV is production, so requests that are not encrypted are accepted and answered in plain text. Set required: true once every client encrypts";

const before = process.env.NODE_ENV;
let warn: ReturnType<typeof spyOn<Console, "warn">>;
beforeEach(() => {
  warn = spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(async () => {
  warn.mockRestore();
  if (before === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = before;
  await closeAll();
});

/** The warnings about plain requests logged so far. */
const warnings = (): unknown[] =>
  warn.mock.calls.filter(([line]) => String(line).endsWith(WARNING));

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
    await start(moduleWith({ controllers: [NotesController] }));
    expect(warnings()).toHaveLength(1);
  });

  it("warns once for the module's required: false too", async () => {
    process.env.NODE_ENV = "production";
    await start(
      moduleWith(
        { controllers: [StrictController] },
        EncryptionModule.forRoot({ keys: KEYS.privateKey, required: false }),
      ),
    );
    expect(warnings()).toHaveLength(1);
  });

  it("does not warn where every route requires encryption, nor outside production", async () => {
    process.env.NODE_ENV = "production";
    await start(moduleWith({ controllers: [StrictController] }));
    process.env.NODE_ENV = "development";
    await start(moduleWith({ controllers: [NotesController] }));
    expect(warnings()).toEqual([]);
  });
});
