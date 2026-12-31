/**
 * `@Session()`, `@CurrentUser()` (`./auth`) and `@Locale()`, `@Text()`
 * (`./i18n`) take pipes, or a `ParamDecoratorOptions` object: its pipes run
 * on NestJS 11 and 12, and its schema reaches the pipes' `ArgumentMetadata`
 * on NestJS 12, while NestJS 11, which has nowhere to put one, refuses it
 * where the decorator is applied. The same file runs in the Nest 11 matrix
 * copy, so each case says what it expects of the installed major.
 *
 * `reflect-metadata` is imported last per the import-sort rule. No top-level
 * `await`: it perturbs decorator metadata in other gateway test files.
 */
import type { LogValue, StandardSchemaV1 } from "@bunnery/common";
import type { LocaleText } from "@bunnery/i18n";
import type {
  ArgumentMetadata,
  INestApplication,
  PipeTransform,
} from "@nestjs/common";
import { readFileSync } from "node:fs";
import { createI18n, defineMessages } from "@bunnery/i18n";
import {
  Controller,
  createParamDecorator,
  Get,
  Injectable,
  Module,
  UseGuards,
} from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { BunHttpAdapter } from "../lib";
import {
  AllowAnonymous,
  AuthGuard,
  AuthModule,
  CurrentUser,
  Session,
} from "../lib/auth";
import { I18nModule, Locale, Text } from "../lib/i18n";
import { nestTakesSchema } from "../lib/paramDecorator";
import { makeAuth } from "./authFixtures";
import "reflect-metadata";

/** The installed NestJS major, read from its manifest. */
const NEST_MAJOR = Number(
  (
    JSON.parse(
      readFileSync(
        Bun.resolveSync("@nestjs/common/package.json", import.meta.dir),
        "utf8",
      ),
    ) as { version: string }
  ).version.split(".")[0],
);

const SHOP = defineMessages("shop", { hello: "Hello" });

/** Upper-cases a string value. */
@Injectable()
class Upper implements PipeTransform<string, string> {
  transform(value: string): string {
    return value.toUpperCase();
  }
}

/** Reads a `LocaleText` as its locale, marked. */
class TextLocale implements PipeTransform<LocaleText, string> {
  transform(value: LocaleText): string {
    return `text:${value.locale}`;
  }
}

/** What a missing session or user becomes. */
class Nobody implements PipeTransform<LogValue, string> {
  transform(value: LogValue): string {
    return value === null ? "nobody" : "somebody";
  }
}

/** A schema whose identity a pipe can check. */
const SCHEMA: StandardSchemaV1 = {
  "~standard": {
    version: 1,
    vendor: "param-decorator-test",
    validate: (value) => ({ value }),
  },
};

/** Says whether its `ArgumentMetadata` carried {@link SCHEMA}. */
class SawSchema implements PipeTransform<string, string> {
  transform(value: string, metadata: ArgumentMetadata): string {
    const seen = "schema" in metadata && metadata.schema === SCHEMA;
    return `${value}:${seen ? "schema" : "none"}`;
  }
}

@Controller("lang")
class LangController {
  @Get("options")
  options(@Locale({ pipes: [Upper] }) locale: string) {
    return { locale };
  }

  @Get("pipes")
  pipes(@Locale(Upper, new Upper()) locale: string) {
    return { locale };
  }

  @Get("text")
  text(@Text({ pipes: [new TextLocale()] }) text: string) {
    return { text };
  }

  @Get("plain")
  plain(@Locale() locale: string, @Locale({}) empty: string) {
    return { locale, empty };
  }
}

@Controller("who")
@UseGuards(AuthGuard)
class WhoController {
  @Get()
  @AllowAnonymous()
  who(
    @CurrentUser({ pipes: [Nobody] }) user: string,
    @Session(Nobody) session: string,
  ) {
    return { user, session };
  }
}

const apps: INestApplication[] = [];
let adapter: BunHttpAdapter;
let i18n: ReturnType<typeof createI18n>;

beforeAll(async () => {
  i18n = createI18n({ catalogues: [SHOP], locales: ["en", "fr"] });
  @Module({
    imports: [
      I18nModule.forRoot({ i18n }),
      AuthModule.forRoot({ auth: makeAuth() }),
    ],
    controllers: [LangController, WhoController],
  })
  class AppModule {}
  adapter = new BunHttpAdapter(0);
  const app = await NestFactory.create(AppModule, adapter, {
    logger: false,
    abortOnError: false,
  });
  apps.push(app);
  await app.init();
});

afterAll(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
  i18n.close();
});

const fr = { headers: { "accept-language": "fr" } };

describe(`the parameter decorators' options (NestJS ${NEST_MAJOR})`, () => {
  it("run an options object's pipes", async () => {
    expect(await (await adapter.fetch("/lang/options", fr)).json()).toEqual({
      locale: "FR",
    });
    expect(await (await adapter.fetch("/lang/text", fr)).json()).toEqual({
      text: "text:fr",
    });
  });

  it("run pipes given as arguments, as before", async () => {
    expect(await (await adapter.fetch("/lang/pipes", fr)).json()).toEqual({
      locale: "FR",
    });
  });

  it("take no argument, or an empty options object", async () => {
    expect(await (await adapter.fetch("/lang/plain", fr)).json()).toEqual({
      locale: "fr",
      empty: "fr",
    });
  });

  it("run the pipes of @CurrentUser() and @Session() too", async () => {
    expect(await (await adapter.fetch("/who")).json()).toEqual({
      user: "nobody",
      session: "nobody",
    });
  });

  it("know whether this NestJS takes a schema", () => {
    expect(nestTakesSchema()).toBe(NEST_MAJOR >= 12);
  });

  it("hand a schema to the pipes on NestJS 12, and refuse it on NestJS 11", async () => {
    if (NEST_MAJOR < 12) {
      for (const [decorator, name] of [
        [Locale, "@Locale()"],
        [Text, "@Text()"],
        [Session, "@Session()"],
        [CurrentUser, "@CurrentUser()"],
      ] as const) {
        expect(() => decorator({ schema: SCHEMA })).toThrow(TypeError);
        expect(() => decorator({ schema: SCHEMA, pipes: [Upper] })).toThrow(
          `${name}: a schema needs NestJS 12`,
        );
      }
      return;
    }
    @Controller("schema")
    class SchemaController {
      @Get()
      show(
        @Locale({ schema: SCHEMA, pipes: [SawSchema] }) withSchema: string,
        @Locale({ pipes: [SawSchema] }) without: string,
      ) {
        return { withSchema, without };
      }
    }
    @Module({
      imports: [I18nModule.forRoot({ i18n })],
      controllers: [SchemaController],
    })
    class SchemaModule {}
    const own = new BunHttpAdapter(0);
    const app = await NestFactory.create(SchemaModule, own, {
      logger: false,
      abortOnError: false,
    });
    apps.push(app);
    await app.init();
    expect(await (await own.fetch("/schema", fr)).json()).toEqual({
      withSchema: "fr:schema",
      without: "fr:none",
    });
  });

  it("are needed on NestJS 11, whose own decorator drops an options object's pipes", () => {
    // Why the options are handed on as positional pipes: Nest 11 takes the
    // object as the factory's data, and records no pipe.
    const raw = createParamDecorator<{ pipes: (typeof Upper)[] } | undefined>(
      () => null,
    );
    class Target {
      method(): void {}
    }
    raw({ pipes: [Upper] })(Target.prototype, "method", 0);
    const stored: Record<string, { pipes: unknown[] }> = Reflect.getMetadata(
      "__routeArguments__",
      Target,
      "method",
    );
    const pipes = Object.values(stored).flatMap((entry) => entry.pipes);
    expect(pipes).toEqual(NEST_MAJOR >= 12 ? [Upper] : []);
  });
});
