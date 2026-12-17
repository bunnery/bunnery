/**
 * `EncryptionModule` itself: where its options come from, what it provides,
 * the public key route, what it refuses while the application starts, and how
 * `@Encrypted()` shows in the OpenAPI documents a typed client is made from.
 *
 * `reflect-metadata` is imported last per the import-sort rule.
 */
import type { Encryptor } from "@bunnery/encryption";
import type { Decryptor } from "@bunnery/encryption/server";
import type { EncryptionModuleOptions } from "../lib/encryption";
import { Buffer } from "node:buffer";
import { createClient } from "@bunnery/client";
import { generateRoutes } from "@bunnery/client/codegen";
import { ConfigError } from "@bunnery/common";
import { generateOpenApi } from "@bunnery/common/lib/docs";
import { createEncryptor } from "@bunnery/encryption";
import { encryptRoutes } from "@bunnery/encryption/client";
import { encryptedRoute } from "@bunnery/encryption/http";
import {
  createDecryptor,
  generateEncryptionKeys,
} from "@bunnery/encryption/server";
import {
  Body,
  Controller,
  Get,
  Injectable,
  Logger,
  Module,
  Post,
  Scope,
} from "@nestjs/common";
import { APP_GUARD, NestFactory } from "@nestjs/core";
import { MessagePattern } from "@nestjs/microservices";
import { ExpressAdapter } from "@nestjs/platform-express";
import { ApiExtension, DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { SubscribeMessage, WebSocketGateway } from "@nestjs/websockets";
import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";
import { BunWebSocketAdapter } from "../lib/BunWebSocketAdapter";
import { Describe } from "../lib/describe";
import {
  DECRYPTOR,
  Encrypted,
  EncryptionModule,
  InjectDecryptor,
} from "../lib/encryption";
import { EncryptedGuard } from "../lib/encryption/encryption.guard";
import { EncryptionService } from "../lib/encryption/encryption.service";
import {
  closeAll,
  failureOf,
  json,
  KEYS,
  moduleWith,
  read,
  refusalOf,
  start,
} from "./encryptionFixtures";
import "reflect-metadata";

afterEach(closeAll);

const { privateKey: keys } = KEYS;

@Controller("cards")
class CardsController {
  constructor(@InjectDecryptor() readonly decryptor: Decryptor) {}

  @Post()
  @Encrypted()
  add(@Body() body: unknown) {
    return body;
  }

  @Post("value")
  async value(@Body() { card }: { card: string }) {
    return { card: await this.decryptor.decrypt(card, { purpose: "card" }) };
  }
}

/** The error an application over `module` fails to start with. */
async function bootError(module: new () => object): Promise<string> {
  const adapter = new BunHttpAdapter(0);
  const error = await failureOf(
    start(module, {
      adapter,
      // Without one, a gateway that does start has Nest end the process.
      configure: (app) =>
        app.useWebSocketAdapter(
          new BunWebSocketAdapter({ httpAdapter: adapter }),
        ),
    }),
  );
  expect(error).toBeInstanceOf(ConfigError);
  return (error as Error).message;
}

describe("where the options come from", () => {
  it("forRootAsync() takes them from injected providers", async () => {
    @Injectable()
    class Vault {
      /** The private keys. */
      readonly keys = keys;
    }
    @Module({ providers: [Vault], exports: [Vault] })
    class VaultModule {}
    const { call } = await start(
      moduleWith(
        { controllers: [CardsController] },
        EncryptionModule.forRootAsync({
          imports: [VaultModule],
          inject: [Vault],
          useFactory: async (vault: Vault) => {
            await Bun.sleep(1);
            return { keys: vault.keys, maxBytes: 50 };
          },
        }),
      ),
    );
    expect(await read(await call("/cards", json({ a: 1 })))).toEqual([
      201,
      true,
      { a: 1 },
    ]);
    expect(await refusalOf(await call("/cards", json("x".repeat(60))))).toBe(
      "413 TOO_LARGE",
    );
  });

  it("forRootAsync() refuses a request-scoped provider", async () => {
    @Injectable({ scope: Scope.REQUEST })
    class PerRequest {}
    @Module({ providers: [PerRequest], exports: [PerRequest] })
    class PerRequestModule {}
    expect(
      await bootError(
        moduleWith(
          {},
          EncryptionModule.forRootAsync({
            imports: [PerRequestModule],
            inject: [PerRequest],
            useFactory: () => ({ keys }),
          }),
        ),
      ),
    ).toContain("request-scoped");
  });

  it("a decryptor made elsewhere is used as it is", async () => {
    const decryptor = createDecryptor({ keys });
    const { app, call } = await start(
      moduleWith(
        { controllers: [CardsController] },
        EncryptionModule.forRoot({ decryptor }),
      ),
    );
    expect(app.get<Decryptor>(DECRYPTOR)).toBe(decryptor);
    expect((await call("/cards", json({}))).encrypted).toBe(true);
    expect(decryptor.stats()[0]?.opened).toBe(1);
  });

  it("an audience is checked", async () => {
    const { call } = await start(
      moduleWith(
        { controllers: [CardsController] },
        EncryptionModule.forRoot({ keys, audience: "north" }),
      ),
    );
    expect(await refusalOf(await call("/cards", json({})))).toBe(
      "400 DECRYPTION_FAILED",
    );
  });

  it("with global: false, each part of an application has its own keys", async () => {
    const other = generateEncryptionKeys({ id: "other" });
    @Controller("other")
    class OtherController {
      @Post()
      @Encrypted()
      add() {
        return "other";
      }
    }
    @Module({
      imports: [EncryptionModule.forRoot({ keys, global: false })],
      controllers: [CardsController],
    })
    class CardsModule {}
    @Module({
      imports: [
        EncryptionModule.forRoot({ keys: other.privateKey, global: false }),
      ],
      controllers: [OtherController],
    })
    class OtherModule {}
    @Module({ imports: [CardsModule, OtherModule] })
    class Both {}
    const cards = await start(Both);
    const others = await start(Both, { publicKey: other.publicKey });
    expect(await refusalOf(await cards.call("/cards", json({})))).toBe(201);
    expect(await refusalOf(await cards.call("/other", json({})))).toBe(
      "422 UNKNOWN_KEY",
    );
    expect(await refusalOf(await others.call("/other", json({})))).toBe(201);
    expect(await refusalOf(await others.call("/cards", json({})))).toBe(
      "422 UNKNOWN_KEY",
    );
  });
});

describe("@InjectDecryptor()", () => {
  it("opens single values, on a route that is not encrypted", async () => {
    const { adapter } = await start(
      moduleWith({ controllers: [CardsController] }),
    );
    const card = await createEncryptor({ publicKeys: KEYS.publicKey }).encrypt(
      "4242",
      { purpose: "card" },
    );
    const response = await adapter.fetch("/cards/value", json({ card }));
    expect(await response.json()).toEqual({ card: "4242" });
  });

  it("works in an application without HTTP", async () => {
    const context = await NestFactory.createApplicationContext(
      moduleWith({}, EncryptionModule.forRoot({ keys, publicKeysPath: "/k" })),
      { logger: false, abortOnError: false },
    );
    const value = await createEncryptor({ publicKeys: KEYS.publicKey }).encrypt(
      1,
      { purpose: "n" },
    );
    expect(
      await context.get<Decryptor>(DECRYPTOR).decrypt(value, { purpose: "n" }),
    ).toBe(1);
    await context.close();
  });
});

describe("publicKeysPath", () => {
  it("answers the current key, before guards and a wildcard route, with CORS, without a prefix", async () => {
    @Controller()
    class CatchAll {
      @Get("*path")
      all() {
        return "caught";
      }
    }
    const { adapter } = await start(
      moduleWith(
        {
          controllers: [CatchAll],
          providers: [
            { provide: APP_GUARD, useValue: { canActivate: () => false } },
          ],
        },
        EncryptionModule.forRoot({ keys, publicKeysPath: "/encryption-keys" }),
      ),
      {
        configure: (app) => {
          app.enableCors({ origin: "https://shop.example" });
          app.setGlobalPrefix("api");
        },
      },
    );
    const response = await adapter.fetch("/encryption-keys", {
      headers: { origin: "https://shop.example" },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBe(
      "https://shop.example",
    );
    expect(response.headers.get("cache-control")).toBe("no-cache");
    expect(await response.json()).toEqual({ publicKeys: [KEYS.publicKey] });
    // Control: the guard covers the rest.
    expect((await adapter.fetch("/api/other")).status).toBe(403);
  });

  it("is off by default", async () => {
    const { adapter } = await start(
      moduleWith({ controllers: [CardsController] }),
    );
    expect((await adapter.fetch("/encryption-keys")).status).toBe(404);
  });
});

describe("what is wrong fails the start", () => {
  it.each<[name: string, options: unknown, message: string]>([
    ["no options", undefined, "pass an object with the keys"],
    ["no keys", {}, "EncryptionModule.forRoot(): "],
    ["a public key", { keys: KEYS.publicKey }, "EncryptionModule.forRoot(): "],
    [
      "keys beside a decryptor",
      { keys, decryptor: createDecryptor({ keys }) },
      "pass either a decryptor, or the options to make one",
    ],
    ["another decryptor", { decryptor: {} }, "createDecryptor()"],
    ["required: 'false'", { keys, required: "false" }, "required must be"],
    ["maxBytes: 0", { keys, maxBytes: 0 }, "maxBytes"],
    ["a path that is text", { keys, path: "/api" }, "path must be a function"],
    ["a replay store of another kind", { keys, replay: {} }, "replay.store"],
    [
      "publicKeysPath without a slash",
      { keys, publicKeysPath: "keys" },
      'publicKeysPath must be a path that starts with "/"',
    ],
  ])("%s", async (_name, options, message) => {
    const error = await bootError(
      moduleWith(
        {},
        EncryptionModule.forRoot(options as EncryptionModuleOptions),
      ),
    );
    expect(error).toContain(message);
    expect(error).not.toContain(keys);
    expect(error).not.toContain(KEYS.publicKey);
  });

  it("an option of @Encrypted(), with the route it is on", async () => {
    @Controller()
    class Wrong {
      @Get("wrong")
      @Encrypted({ maxBytes: -1 })
      wrong() {}
    }
    expect(await bootError(moduleWith({ controllers: [Wrong] }))).toStartWith(
      "@Encrypted() on Wrong.wrong: maxBytes",
    );
  });

  it("@Encrypted() where no HTTP route is", async () => {
    @WebSocketGateway()
    class ChatGateway {
      @Encrypted()
      @SubscribeMessage("say")
      say() {}
    }
    @WebSocketGateway()
    @Encrypted()
    class WholeGateway {}
    @Injectable()
    class Service {
      @Encrypted()
      work() {}
    }
    @Controller()
    class Messages {
      @Encrypted()
      @MessagePattern("sum")
      sum() {}
    }
    @Controller()
    @Encrypted()
    class Mixed {
      @Get("in")
      get() {}

      @MessagePattern("sum")
      sum() {}
    }
    @Controller()
    class NoRoute {
      @Encrypted()
      helper() {}
    }
    const errors = await Promise.all([
      ...[ChatGateway, WholeGateway, Service].map((provider) =>
        bootError(moduleWith({ providers: [provider] })),
      ),
      ...[Messages, Mixed, NoRoute].map((controller) =>
        bootError(moduleWith({ controllers: [controller] })),
      ),
    ]);
    expect(errors).toEqual(
      [
        "ChatGateway.say",
        "WholeGateway",
        "Service.work",
        "Messages.sum",
        "Mixed.sum",
        "NoRoute.helper",
      ].map(
        (name) =>
          `@Encrypted() on ${name}: it covers the HTTP routes of controllers only, not gateways, message handlers or other providers`,
      ),
    );
  });

  it("@Encrypted() without the module", async () => {
    @Module({ controllers: [CardsController] })
    class Without {}
    expect(String(await failureOf(start(Without)))).toContain(
      "EncryptionService",
    );
  });

  it("encrypted routes on another HTTP adapter, and no other use of the module there", async () => {
    const create = (module: new () => object) =>
      NestFactory.create(module, new ExpressAdapter(), {
        logger: false,
        abortOnError: false,
      });
    const error = await failureOf(
      create(moduleWith({ controllers: [CardsController] })),
    );
    expect(error).toBeInstanceOf(ConfigError);
    expect((error as Error).message).toContain("BunHttpAdapter");
    const app = await create(moduleWith({}));
    expect(app.get<Decryptor>(DECRYPTOR)).toBeDefined();
    await app.close();
  });

  it("options that are no object, and a decorated accessor, as the class is defined", () => {
    expect(() => Encrypted(true as never)).toThrow(
      "@Encrypted(): the options must be an object",
    );
    expect(() =>
      Encrypted()({}, "size", {
        get: () => 1,
      }),
    ).toThrow("@Encrypted() on size: only methods are routes");
  });
});

describe("a context that is not HTTP", () => {
  it("is refused by the guard, never let through", async () => {
    const { app } = await start(moduleWith({ controllers: [CardsController] }));
    const guard = new EncryptedGuard(app.get(EncryptionService));
    const handler = (CardsController.prototype as { add: unknown }).add;
    for (const type of ["ws", "rpc", "graphql"])
      expect(() =>
        guard.canActivate({
          getType: () => type,
          getClass: () => CardsController,
          getHandler: () => handler,
        } as never),
      ).toThrow(
        `@Encrypted() on CardsController.add: it covers HTTP routes only, not a "${type}" context`,
      );
  });
});

describe("the documents of an application", () => {
  @Controller("docs")
  @Encrypted()
  class CoveredController {
    @Get("covered")
    covered() {
      return { ok: true };
    }
  }

  @Controller("docs")
  class OwnController {
    @Post("own/:id")
    @Encrypted()
    @Describe({ operationId: "own", extensions: { "x-mine": 1 } })
    own(@Body() body: unknown) {
      return body;
    }

    @Get("plain")
    @ApiExtension("x-mine", 2)
    plain() {}

    @Get("both")
    @ApiExtension("x-mine", 3)
    @Encrypted()
    both() {}
  }

  const Documented = moduleWith({
    controllers: [CoveredController, OwnController],
  });
  const VALUE = (
    encryptedRoute(createDecryptor({ keys })) as unknown as {
      [key: symbol]: Record<string, unknown>;
    }
  )[Symbol.for("@bunnery/common.operationExtensions")]?.[
    "x-bunnery-encryption"
  ];

  /** Each operation's `x-` extensions that are ours or the test's. */
  function marks(document: object): Record<string, unknown> {
    return Object.fromEntries(
      Object.entries(
        (
          document as {
            paths: Record<string, Record<string, Record<string, unknown>>>;
          }
        ).paths,
      ).flatMap(([path, item]) =>
        Object.entries(item).map(([method, operation]) => [
          `${method} ${path}`,
          [operation["x-bunnery-encryption"], operation["x-mine"]],
        ]),
      ),
    );
  }

  const EXPECTED = {
    "get /v/docs/covered": [VALUE, undefined],
    "post /v/docs/own/{id}": [VALUE, 1],
    "get /v/docs/plain": [undefined, 2],
    "get /v/docs/both": [VALUE, 3],
  };

  it("say which routes are encrypted, as encryptedRoute() does on a plain one, and so does the client's manifest", async () => {
    expect(VALUE).toEqual({ mediaType: "application/vnd.bunnery.encrypted" });
    const { adapter, call } = await start(Documented, {
      configure: (app) => app.setGlobalPrefix("v"),
    });
    const { document } = generateOpenApi(adapter.getInstance(), {
      title: "shop",
      version: "1",
    });
    // `@ApiExtension()` is @nestjs/swagger's own.
    expect(marks(document)).toEqual({
      ...EXPECTED,
      "get /v/docs/plain": [undefined, undefined],
      "get /v/docs/both": [VALUE, undefined],
    });

    const code = generateRoutes(document).code;
    const manifestLines = code.match(/^.*encrypted: true.*$/gm) ?? [];
    expect(manifestLines).toHaveLength(3);

    // And the client made from it encrypts those calls, and no other.
    const manifest = await manifestOf(code);
    const encryptor: Encryptor = createEncryptor({
      publicKeys: KEYS.publicKey,
    });
    const sent: (string | null)[] = [];
    const api = createClient({
      baseUrl: "http://shop.test",
      middleware: [encryptRoutes(encryptor, { manifest })],
      fetch: async (request) => {
        sent.push(request.headers.get("content-type"));
        return adapter.fetch(request);
      },
    }) as unknown as {
      request: (key: string, options?: object) => Promise<{ data: unknown }>;
    };
    const { data } = await api.request("POST /v/docs/own/:id", {
      params: { id: "1" },
      body: { card: "4242" },
    });
    expect(data).toEqual({ card: "4242" });
    expect(sent).toEqual(["application/vnd.bunnery.encrypted"]);
    expect((await call("/v/docs/covered")).encrypted).toBe(true);
  });

  it("say it in @nestjs/swagger's too, made before the application is initialised", async () => {
    let document: object = {};
    await start(Documented, {
      configure: (app) => {
        app.setGlobalPrefix("v");
        document = SwaggerModule.createDocument(
          app,
          new DocumentBuilder().setTitle("shop").setVersion("1").build(),
        );
      },
    });
    expect(marks(document)).toEqual({
      ...EXPECTED,
      "post /v/docs/own/{id}": [VALUE, undefined], // `@Describe()` is not swagger's
    });
    expect(
      generateRoutes(
        document as Parameters<typeof generateRoutes>[0],
      ).code.match(/encrypted: true/g),
    ).toHaveLength(3);
  });

  it("say it of an inherited route, and a warning names one that only one of its controllers encrypts", async () => {
    class Base {
      @Get("in")
      get() {}
    }
    @Controller("a")
    @Encrypted()
    class A extends Base {}
    class Shared {
      @Get("in")
      get() {}
    }
    @Controller("b")
    @Encrypted()
    class B extends Shared {}
    @Controller("c")
    class C extends Shared {}
    const warn = spyOn(Logger.prototype, "warn").mockImplementation(() => {});
    try {
      const { adapter, call } = await start(
        moduleWith({ controllers: [A, B, C] }),
      );
      const { document } = generateOpenApi(adapter.getInstance(), {
        title: "shop",
        version: "1",
      });
      expect(marks(document)).toEqual({
        "get /a/in": [VALUE, undefined],
        "get /b/in": [undefined, undefined],
        "get /c/in": [undefined, undefined],
      });
      expect(warn.mock.calls.map(([message]) => String(message))).toEqual([
        "B.get is encrypted and C.get is not, and both are the same inherited method: an OpenAPI document does not say that B.get is encrypted. Override the method in one of the two controllers",
      ]);
      // It is encrypted all the same.
      expect((await adapter.fetch("/b/in")).status).toBe(415);
      expect((await call("/b/in")).encrypted).toBe(true);
      expect((await adapter.fetch("/c/in")).status).toBe(200);
    } finally {
      warn.mockRestore();
    }
  });
});

/** The `manifest` a generated module exports. */
async function manifestOf(
  code: string,
): Promise<Record<string, { encrypted?: boolean }>> {
  const javascript = new Bun.Transpiler({ loader: "ts" }).transformSync(code);
  const module = (await import(
    `data:text/javascript;base64,${Buffer.from(javascript).toString("base64")}`
  )) as { manifest: Record<string, { encrypted?: boolean }> };
  return module.manifest;
}
