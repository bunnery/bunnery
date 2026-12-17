/**
 * The path a request was encrypted for, against the one `@Encrypted()` sees,
 * wherever Nest puts a route: under a global prefix, a version, a controller's
 * path, a `RouterModule` prefix or another application. The client seals the
 * path it calls, and only a proxy that changes it needs the `path` option.
 *
 * `reflect-metadata` is imported last per the import-sort rule.
 */
import type { INestApplication } from "@nestjs/common";
import { BunHttpAdapter as CommonAdapter, BunRouter } from "@bunnery/common";
import {
  Controller,
  Get,
  Param,
  Post,
  RequestMethod,
  Version,
  VERSION_NEUTRAL,
  VersioningType,
} from "@nestjs/common";
import { NestFactory, RouterModule } from "@nestjs/core";
import { afterEach, describe, expect, it } from "bun:test";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";
import { Encrypted, EncryptionModule } from "../lib/encryption";
import {
  closeAll,
  json,
  KEYS,
  moduleWith,
  read,
  refusalOf,
  start,
} from "./encryptionFixtures";
import "reflect-metadata";

afterEach(closeAll);

@Controller({ path: "orders/:shop", version: ["1", VERSION_NEUTRAL] })
@Encrypted()
class OrdersController {
  @Get("items/:id")
  item(@Param() params: Record<string, string>) {
    return params;
  }

  @Post()
  add() {
    return "added";
  }

  @Get("items/:id")
  @Version("2")
  second() {
    return "version 2";
  }
}

const Orders = moduleWith({ controllers: [OrdersController] });
const ITEM = [200, true, { shop: "north", id: "7" }] as const;

describe("a route's path", () => {
  it("is the one the client calls, with a controller's path and params", async () => {
    const { call } = await start(Orders);
    expect(await read(await call("/orders/north/items/7"))).toEqual([...ITEM]);
    expect(await read(await call("/orders/north", json({})))).toEqual([
      201,
      true,
      "added",
    ]);
    // Escapes, a trailing slash and a query are compared as they were sent.
    expect(
      await read(await call("/orders/n%C3%B6rd/items/a%20b/?q=%7e")),
    ).toEqual([200, true, { shop: "nörd", id: "a b" }]);
  });

  it.each<
    [
      name: string,
      configure: (app: INestApplication) => void,
      path: string,
      headers: Record<string, string>,
      body: unknown,
    ]
  >([
    [
      "a global prefix",
      (app) => app.setGlobalPrefix("api"),
      "/api/orders/north/items/7",
      {},
      ITEM[2],
    ],
    [
      "a global prefix with a route left out of it",
      (app) =>
        app.setGlobalPrefix("api", {
          exclude: [{ path: "orders/:shop", method: RequestMethod.POST }],
        }),
      "/api/orders/north/items/7",
      {},
      ITEM[2],
    ],
    [
      "a version in the path, under a prefix",
      (app) =>
        app
          .setGlobalPrefix("api")
          .enableVersioning({ type: VersioningType.URI }),
      "/api/v1/orders/north/items/7",
      {},
      ITEM[2],
    ],
    [
      "another version in the path",
      (app) => app.enableVersioning({ type: VersioningType.URI }),
      "/v2/orders/north/items/7",
      {},
      "version 2",
    ],
    [
      "a version in a header",
      (app) =>
        app.enableVersioning({ type: VersioningType.HEADER, header: "x-v" }),
      "/orders/north/items/7",
      { "x-v": "2" },
      "version 2",
    ],
  ])("is that under %s", async (_name, configure, path, headers, body) => {
    const { call } = await start(Orders, { configure });
    expect(await read(await call(path, { headers }))).toEqual([
      200,
      true,
      body,
    ]);
  });

  it("is that under RouterModule", async () => {
    const { call } = await start(
      moduleWith({
        imports: [
          Orders,
          RouterModule.register([{ path: "shops", module: Orders }]),
        ],
      }),
    );
    expect(await read(await call("/shops/orders/north/items/7"))).toEqual([
      ...ITEM,
    ]);
  });

  it("is that for an application beside another on one adapter", async () => {
    const adapter = new BunHttpAdapter(0);
    const Other = moduleWith({ controllers: [OrdersController] });
    const { call } = await start(Orders, {
      adapter,
      configure: (app) => app.setGlobalPrefix("one"),
    });
    const second = await NestFactory.create(Other, adapter, {
      logger: false,
      abortOnError: false,
    });
    second.setGlobalPrefix("two");
    await second.init();
    for (const prefix of ["one", "two"])
      expect(await read(await call(`/${prefix}/orders/north/items/7`))).toEqual(
        [...ITEM],
      );
  });

  it("is the whole one for an application mounted under a path of another", async () => {
    const { call } = await start(Orders, {
      server: (adapter) => {
        const outer = new CommonAdapter(0);
        outer.use("/shop", adapter.getInstance<BunRouter>());
        return (request) => outer.fetch(request);
      },
    });
    expect(await read(await call("/shop/orders/north/items/7"))).toEqual([
      ...ITEM,
    ]);
  });
});

describe("a proxy that changes the path", () => {
  /** A proxy that takes `/public` off. */
  const strip = (request: Request) =>
    new Request(request.url.replace("/public/", "/"), request);

  it("is refused without the path option", async () => {
    const { call } = await start(Orders, { change: strip });
    expect(await refusalOf(await call("/public/orders/north/items/7"))).toBe(
      "400 WRONG_ROUTE",
    );
  });

  it("is told of by the module's path option, or a route's", async () => {
    const { call } = await start(
      moduleWith(
        { controllers: [OrdersController] },
        EncryptionModule.forRoot({
          keys: KEYS.privateKey,
          path: (req) => `/public${req.path}`,
        }),
      ),
      { change: strip },
    );
    expect(await read(await call("/public/orders/north/items/7"))).toEqual([
      ...ITEM,
    ]);

    @Controller()
    class Routes {
      @Get("behind")
      @Encrypted({ path: (req) => `/public${req.path}` })
      behind() {
        return "behind";
      }

      @Get("direct")
      @Encrypted()
      direct() {
        return "direct";
      }
    }
    const own = await start(moduleWith({ controllers: [Routes] }), {
      change: strip,
    });
    expect(await read(await own.call("/public/behind"))).toEqual([
      200,
      true,
      "behind",
    ]);
    expect(await refusalOf(await own.call("/public/direct"))).toBe(
      "400 WRONG_ROUTE",
    );
    expect(await read(await own.call("/direct"))).toEqual([
      200,
      true,
      "direct",
    ]);
  });
});

describe("a message for one route", () => {
  it("is refused on another, of the same controller and with another param", async () => {
    let to = "/orders/north/items/7";
    const { call } = await start(Orders, {
      change: (request) => new Request(`http://shop.test${to}`, request),
    });
    expect((await call("/orders/north/items/7")).status).toBe(200);
    to = "/orders/south/items/7";
    expect(await refusalOf(await call("/orders/north/items/7"))).toBe(
      "400 WRONG_ROUTE",
    );
    to = "/orders/north/items/7?as=admin";
    expect(await refusalOf(await call("/orders/north/items/7"))).toBe(
      "400 WRONG_ROUTE",
    );
  });
});

describe("a @bunnery/common router mounted in the application", () => {
  it("is not covered by @Encrypted(): it runs below Nest", async () => {
    const { adapter } = await start(Orders, {
      configure: (app) => {
        const router = new BunRouter();
        router.get("/ping", (_req, res) => res.send("pong"));
        app.use("/raw", router);
      },
    });
    expect(await (await adapter.fetch("/raw/ping")).text()).toBe("pong");
  });
});
