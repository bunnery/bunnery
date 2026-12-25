/**
 * `@bunnery/nest/i18n`: `I18nModule` on `BunHttpAdapter`, without a socket.
 * The request's language and text in handlers (`@Locale()`, `@Text()`),
 * the instance by injection, error answers translated by `code` (an
 * exception filter's, a pipe's), `forRootAsync()`, and what it refuses
 * while the application starts.
 *
 * `reflect-metadata` is imported last per the import-sort rule.
 */
import type { INestApplication } from "@nestjs/common";
import type { I18n, LocaleText } from "@bunnery/i18n";
import { ConfigError } from "@bunnery/common";
import { createI18n, defineMessages } from "@bunnery/i18n";
import {
  Controller,
  Get,
  Injectable,
  Module,
  NotFoundException,
  Scope,
} from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { ExpressAdapter } from "@nestjs/platform-express";
import { afterEach, describe, expect, it } from "bun:test";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";
import { I18N, I18nModule, InjectI18n, Locale, Text } from "../lib/i18n";
import "reflect-metadata";

const SHOP = defineMessages("shop", {
  items: "{count, plural, one {# item} other {# items}}",
});
const PROBLEMS = defineMessages("problems", {
  NOT_FOUND: "Not found",
  NOT_FOUND_detail: "No basket {basket}",
});

const instances: I18n[] = [];
const apps: INestApplication[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
  for (const each of instances.splice(0)) each.close();
});

function make(): I18n {
  const i18n = createI18n({
    catalogues: [SHOP, PROBLEMS],
    locales: ["en", "fr"],
    messages: {
      fr: {
        "shop.items": "{count, plural, one {# article} other {# articles}}",
        "problems.NOT_FOUND": "Introuvable",
        "problems.NOT_FOUND_detail": "Aucun panier {basket}",
      },
    },
  });
  instances.push(i18n);
  return i18n;
}

@Controller("bare")
class BareController {
  @Get()
  show(@Locale() locale: string) {
    return { locale };
  }

  @Get("text")
  text(@Text() text: LocaleText) {
    return { locale: text.locale };
  }
}

@Controller("basket")
class BasketController {
  constructor(@InjectI18n() readonly i18n: I18n) {}

  @Get()
  show(@Locale() locale: string, @Text() text: LocaleText) {
    return { locale, items: text.t(SHOP.items, { count: 2 }) };
  }

  @Get("missing")
  missing() {
    throw new NotFoundException({
      statusCode: 404,
      code: "NOT_FOUND",
      error: "Not found",
      basket: "b-7",
    });
  }

  @Get("mail")
  mail() {
    return { subject: this.i18n.forLocale("fr").t(SHOP.items, { count: 1 }) };
  }
}

function appModule(imports: unknown[]): new () => object {
  @Module({ imports: imports as never[], controllers: [BasketController] })
  class AppModule {}
  return AppModule;
}

async function start(
  module: new () => object,
  adapter: BunHttpAdapter | ExpressAdapter = new BunHttpAdapter(0),
): Promise<BunHttpAdapter> {
  const app = await NestFactory.create(module, adapter, {
    logger: false,
    abortOnError: false,
  });
  apps.push(app);
  await app.init();
  return adapter as BunHttpAdapter;
}

const fr = { headers: { "accept-language": "fr-CA, en;q=0.5" } };

describe("I18nModule", () => {
  it("gives handlers the request's language and text", async () => {
    const adapter = await start(
      appModule([I18nModule.forRoot({ i18n: make() })]),
    );
    const answer = await adapter.fetch("/basket", fr);
    expect(await answer.json()).toEqual({ locale: "fr", items: "2 articles" });
    expect(answer.headers.get("content-language")).toBe("fr");
    expect(answer.headers.get("vary")).toContain("Accept-Language");
    const english = await adapter.fetch("/basket");
    expect(await english.json()).toEqual({ locale: "en", items: "2 items" });
  });

  it("reads the cookie first", async () => {
    const adapter = await start(
      appModule([I18nModule.forRoot({ i18n: make(), cookie: "lang" })]),
    );
    const answer = await adapter.fetch("/basket", {
      headers: { cookie: "lang=fr", "accept-language": "en" },
    });
    expect(((await answer.json()) as { locale: string }).locale).toBe("fr");
    expect(answer.headers.get("vary")).toContain("Cookie");
  });

  it("provides the instance under I18N and @InjectI18n()", async () => {
    const i18n = make();
    const adapter = await start(appModule([I18nModule.forRoot({ i18n })]));
    const app = apps.at(-1)!;
    expect(app.get<I18n>(I18N)).toBe(i18n);
    expect(await (await adapter.fetch("/basket/mail")).json()).toEqual({
      subject: "1 article",
    });
  });

  it("translates an exception's answer by its code, with problems", async () => {
    const adapter = await start(
      appModule([I18nModule.forRoot({ i18n: make(), problems: PROBLEMS })]),
    );
    const answer = await adapter.fetch("/basket/missing", fr);
    expect(answer.status).toBe(404);
    expect(await answer.json()).toEqual({
      statusCode: 404,
      code: "NOT_FOUND",
      error: "Introuvable",
      basket: "b-7",
    });
    // Without problems, the answer is left as it is.
    const plain = await start(
      appModule([I18nModule.forRoot({ i18n: make() })]),
    );
    expect(
      (
        (await (await plain.fetch("/basket/missing", fr)).json()) as {
          error: string;
        }
      ).error,
    ).toBe("Not found");
  });

  it("takes its options from a factory with forRootAsync()", async () => {
    const i18n = make();
    @Injectable()
    class Settings {
      readonly cookie = "lang";
    }
    @Module({ providers: [Settings], exports: [Settings] })
    class SettingsModule {}
    const adapter = await start(
      appModule([
        I18nModule.forRootAsync({
          imports: [SettingsModule],
          inject: [Settings],
          useFactory: async (settings: Settings) => ({
            i18n,
            cookie: settings.cookie,
            problems: PROBLEMS,
          }),
        }),
      ]),
    );
    const answer = await adapter.fetch("/basket", {
      headers: { cookie: "lang=fr" },
    });
    expect(((await answer.json()) as { items: string }).items).toBe(
      "2 articles",
    );
    expect(apps.at(-1)!.get<I18n>(I18N)).toBe(i18n);
  });

  it("refuses what it cannot install, while the application starts", async () => {
    const refusal = async (
      module: new () => object,
      adapter?: BunHttpAdapter | ExpressAdapter,
    ): Promise<unknown> =>
      start(module, adapter).then(
        () => undefined,
        (error: unknown) => error,
      );

    const notAnInstance = await refusal(
      appModule([I18nModule.forRoot({ i18n: {} as I18n })]),
    );
    expect(notAnInstance).toBeInstanceOf(ConfigError);
    expect((notAnInstance as Error).message).toBe(
      "I18nModule.forRoot(): i18nMiddleware: i18n must be an instance createI18n() made",
    );

    const badCookie = await refusal(
      appModule([I18nModule.forRoot({ i18n: make(), cookie: "" })]),
    );
    expect((badCookie as Error).message).toBe(
      "I18nModule.forRoot(): i18nMiddleware: cookie must be a non-empty string",
    );

    const foreign = await refusal(
      appModule([
        I18nModule.forRoot({
          i18n: make(),
          problems: defineMessages("other", { A: "a" }),
        }),
      ]),
    );
    expect((foreign as Error).message).toBe(
      'I18nModule.forRoot(): translateProblems: the catalogue "other" is not one of the instance\'s catalogues',
    );

    const express = await refusal(
      appModule([I18nModule.forRoot({ i18n: make() })]),
      new ExpressAdapter(),
    );
    expect(express).toBeInstanceOf(ConfigError);
    expect((express as Error).message).toBe(
      "I18nModule.forRoot(): the application must be served by @bunnery/nest's BunHttpAdapter",
    );

    @Injectable({ scope: Scope.REQUEST })
    class PerRequest {}
    @Module({ providers: [PerRequest], exports: [PerRequest] })
    class PerRequestModule {}
    const scoped = await refusal(
      appModule([
        I18nModule.forRootAsync({
          imports: [PerRequestModule],
          inject: [PerRequest],
          useFactory: () => ({ i18n: make() }),
        }),
      ]),
    );
    expect((scoped as Error).message).toStartWith(
      "I18nModule.forRootAsync(): inject lists a request-scoped provider",
    );
  });

  it("refuses @Locale() and @Text() on a request the module did not see", async () => {
    @Module({ controllers: [BareController] })
    class Bare {}
    const adapter = await start(Bare);
    expect((await adapter.fetch("/bare")).status).toBe(500);
    expect((await adapter.fetch("/bare/text")).status).toBe(500);
  });
});
