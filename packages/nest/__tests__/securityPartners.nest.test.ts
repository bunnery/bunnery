/**
 * `@bunnery/nest/security`'s partner verification on a real Nest
 * application: `PartnerGuard` over `partnerVerification()`, `@Partner()`,
 * `@PartnerRoute({ components })`, `@InjectPartners()` for a token
 * endpoint, and the module's refusal to start without `rawBody: true`.
 * A refusal is @bunnery/security's own answer, which an exception filter
 * catching everything cannot change. Each refusal has its control.
 *
 * `reflect-metadata` is imported last per the import-sort rule.
 */
import type { BunRequest, BunResponse } from "@bunnery/common";
import type {
  PartnerClient,
  PartnerVerification,
  VerifiedPartner,
} from "@bunnery/security/partners";
import type {
  ArgumentsHost,
  ExceptionFilter,
  INestApplication,
} from "@nestjs/common";
import {
  issueClientSecret,
  partnerVerification,
} from "@bunnery/security/partners";
import { signRequest } from "@bunnery/signatures";
import { memoryReplayStore } from "@bunnery/signatures/server";
import {
  Catch,
  Controller,
  Get,
  HttpCode,
  Module,
  Post,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import { APP_FILTER, NestFactory } from "@nestjs/core";
import { afterEach, describe, expect, it } from "bun:test";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";
import {
  InjectPartners,
  Partner,
  PartnerGuard,
  PartnerRoute,
  SecurityModule,
} from "../lib/security/index";
import "reflect-metadata";

const ORIGIN = "https://api.example.test";
const PARTNER_IP = "203.0.113.9";
const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, [
  "sign",
  "verify",
])) as CryptoKeyPair;
const x = (await crypto.subtle.exportKey("jwk", pair.publicKey)).x as string;
const issued = issueClientSecret({ keyId: "cs1" });

const CLIENT: PartnerClient = {
  id: "acme-orders",
  active: true,
  revision: 1,
  clientAuth: { method: "client_secret", secrets: [issued.credential] },
  requestSigning: {
    alg: "ed25519",
    keys: [{ keyId: "k1", jwk: { kty: "OKP", crv: "Ed25519", x } }],
  },
  tokenBinding: { mode: "none" },
  ipAllowlist: [],
};

/** A fresh verification: its own replay memory, so each app's nonces are its own. */
const verification = (): PartnerVerification =>
  partnerVerification({
    clients: (id) => (id === CLIENT.id ? CLIENT : undefined),
    token: (req) =>
      req.getHeader("authorization") === "Bearer tok-1"
        ? { clientId: CLIENT.id }
        : undefined,
    publicOrigin: ORIGIN,
    tokenEndpoint: `${ORIGIN}/oauth/token`,
    replay: memoryReplayStore(),
    floor: "off",
  });

/** How many times each handler ran. */
const reached: Record<string, number> = {};
const reach = (name: string) => {
  reached[name] = (reached[name] ?? 0) + 1;
};

@Controller("partner")
@UseGuards(PartnerGuard)
class OrdersController {
  @Get("orders")
  list(@Partner() partner: VerifiedPartner) {
    reach("list");
    return { client: partner.client.id, keyId: partner.keyId };
  }

  @Post("orders")
  create(@Partner() partner: VerifiedPartner, @Req() req: BunRequest) {
    reach("create");
    return { client: partner.client.id, body: req.body as unknown };
  }

  @Post("payments")
  @PartnerRoute({ components: ["idempotency-key"] })
  pay(@Partner() partner: VerifiedPartner) {
    reach("pay");
    return { client: partner.client.id };
  }
}

@Controller()
class OpenController {
  @Get("open")
  open(@Partner() partner: VerifiedPartner | undefined) {
    return { partner: partner === undefined ? "none" : partner.client.id };
  }
}

@Controller("oauth")
class TokenController {
  constructor(
    /** The verification, for its client authentication. */
    private readonly partners: PartnerVerification,
  ) {}

  @Post("token")
  @HttpCode(200)
  async token(@Req() req: BunRequest, @Res() res: BunResponse) {
    const outcome = await this.partners.authenticateClient(req);
    if (!outcome.ok) {
      res.status(outcome.status).json({ error: outcome.error });
      return;
    }
    res.json({ access_token: "tok-1", client: outcome.client.id });
  }
}
InjectPartners()(TokenController, undefined, 0);

/** Answers every exception as a 418, to show a refusal never reaches it. */
@Catch()
class EverythingFilter implements ExceptionFilter {
  catch(_error: unknown, host: ArgumentsHost) {
    host.switchToHttp().getResponse<BunResponse>().status(418).json({});
  }
}

/** Applications to close after each test. */
const apps: INestApplication[] = [];
afterEach(async () => {
  for (const app of apps.splice(0).reverse()) await app.close();
});

/** Boots `controllers` under `SecurityModule.forRoot({ partners, … })`. */
async function boot(
  options: {
    readonly rawBody?: boolean;
    readonly module?: unknown;
    readonly filter?: boolean;
    readonly controllers?: (new (...args: never[]) => unknown)[];
  } = {},
): Promise<BunHttpAdapter> {
  const adapter = new BunHttpAdapter();
  class AppModule {}
  Module({
    imports: [
      (options.module ??
        SecurityModule.forRoot({
          policy: {},
          logger: () => {},
          partners: verification(),
        })) as never,
    ],
    controllers: options.controllers ?? [OrdersController, OpenController],
    providers: options.filter
      ? [{ provide: APP_FILTER, useClass: EverythingFilter }]
      : [],
  })(AppModule);
  const app = await NestFactory.create(AppModule, adapter, {
    logger: false,
    abortOnError: false,
    rawBody: options.rawBody ?? true,
  });
  apps.push(app);
  await app.init();
  return adapter;
}

/** A partner call to `path`, signed for the public URL unless `sign` is false, delivered from the partner's address. */
async function call(
  adapter: BunHttpAdapter,
  path: string,
  init: {
    readonly method?: string;
    readonly body?: string;
    readonly headers?: Record<string, string>;
    readonly sign?: false | { readonly components?: string[] };
  } = {},
): Promise<Response> {
  const headers = new Headers({
    authorization: "Bearer tok-1",
    ...init.headers,
  });
  if (init.body !== undefined) headers.set("content-type", "application/json");
  let request = new Request(ORIGIN + path, {
    method: init.method ?? "GET",
    headers,
    body: init.body,
  });
  if (init.sign !== false)
    request = await signRequest(request, {
      alg: "ed25519",
      key: pair.privateKey,
      keyId: "k1",
      ...init.sign,
    });
  return await adapter.fetch(path, {
    method: request.method,
    headers: request.headers,
    body: init.body,
    remoteAddress: PARTNER_IP,
  });
}

describe("PartnerGuard", () => {
  it("lets a verified call through, and @Partner() reads what was verified", async () => {
    const adapter = await boot();
    const response = await call(adapter, "/partner/orders");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      client: "acme-orders",
      keyId: "k1",
    });
  });

  it("checks a signed body's digest over its bytes", async () => {
    const adapter = await boot();
    const ok = await call(adapter, "/partner/orders", {
      method: "POST",
      body: '{"id":1}',
    });
    expect(ok.status).toBe(201);
    expect(await ok.json()).toEqual({ client: "acme-orders", body: { id: 1 } });
  });

  it("a refusal is the partner problem, which an exception filter catching everything cannot change; the handler never runs", async () => {
    const adapter = await boot({ filter: true });
    const before = reached.list ?? 0;
    const unsigned = await call(adapter, "/partner/orders", { sign: false });
    expect(unsigned.status).toBe(401);
    expect(unsigned.headers.get("content-type")).toContain(
      "application/problem+json",
    );
    expect(((await unsigned.json()) as { code: string }).code).toBe(
      "signature-missing",
    );
    const noToken = await call(adapter, "/partner/orders", {
      headers: { authorization: "Bearer nope" },
    });
    expect(((await noToken.json()) as { code: string }).code).toBe(
      "token-invalid",
    );
    expect(reached.list ?? 0).toBe(before);
    // The control: the filter does answer an error the guard throws.
    const open = await call(adapter, "/open");
    expect(open.status).toBe(418);
  });

  it("@PartnerRoute's components are required on its route alone", async () => {
    const adapter = await boot();
    const short = await call(adapter, "/partner/payments", {
      method: "POST",
      body: "{}",
      headers: { "idempotency-key": "k-1" },
    });
    expect(short.status).toBe(401);
    expect(((await short.json()) as { code: string }).code).toBe(
      "signature-components",
    );
    const covered = await call(adapter, "/partner/payments", {
      method: "POST",
      body: "{}",
      headers: { "idempotency-key": "k-1" },
      sign: { components: ["idempotency-key"] },
    });
    expect(covered.status).toBe(201);
    // The control: the same short signature passes where no route asks.
    const other = await call(adapter, "/partner/orders", {
      method: "POST",
      body: "{}",
      headers: { "idempotency-key": "k-1" },
    });
    expect(other.status).toBe(201);
  });

  it("@Partner() on a route the guard does not cover is an error, never an empty partner", async () => {
    const adapter = await boot();
    const response = await call(adapter, "/open");
    expect(response.status).toBe(500);
  });

  it("without partners, a guarded route is an error, not let through", async () => {
    const adapter = await boot({
      module: SecurityModule.forRoot({ policy: {}, logger: () => {} }),
    });
    const before = reached.list ?? 0;
    const response = await call(adapter, "/partner/orders");
    expect(response.status).toBe(500);
    expect(reached.list ?? 0).toBe(before);
  });
});

describe("@InjectPartners() and the token endpoint", () => {
  it("a controller authenticates the client with the module's verification", async () => {
    const adapter = await boot({ controllers: [TokenController] });
    const token = (secret: string) =>
      adapter.fetch("/oauth/token", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "client_credentials",
          client_id: "acme-orders",
          client_secret: secret,
        }).toString(),
        remoteAddress: PARTNER_IP,
      });
    const ok = await token(issued.secret);
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({
      access_token: "tok-1",
      client: "acme-orders",
    });
    expect((await token("wrong")).status).toBe(401);
  });

  it("forRootAsync's factory gives partners too", async () => {
    const adapter = await boot({
      module: SecurityModule.forRootAsync({
        useFactory: () => ({
          policy: {},
          logger: () => {},
          partners: verification(),
        }),
      }),
    });
    expect((await call(adapter, "/partner/orders")).status).toBe(200);
  });
});

describe("the module's checks", () => {
  it("refuses to start without rawBody: true when partners is set", async () => {
    await expect(boot({ rawBody: false })).rejects.toThrow(
      "SecurityModule: partners needs the application created with rawBody: true",
    );
    // The control: without partners the same app starts.
    const adapter = await boot({
      rawBody: false,
      module: SecurityModule.forRoot({ policy: {}, logger: () => {} }),
      controllers: [],
    });
    expect(adapter).toBeInstanceOf(BunHttpAdapter);
  });

  it("refuses partners that are not partnerVerification()'s", async () => {
    await expect(
      boot({
        module: SecurityModule.forRoot({
          policy: {},
          logger: () => {},
          partners: {} as never,
        }),
      }),
    ).rejects.toThrow(
      "SecurityModule: partners must be what partnerVerification() returns",
    );
  });

  it("@PartnerRoute() refuses components it cannot check", () => {
    for (const components of [
      ["Idempotency-Key"],
      ["@signature-params"],
      Array.from({ length: 17 }, (_, i) => `h${i}`),
    ])
      expect(() => PartnerRoute({ components })).toThrow(TypeError);
    expect(() => PartnerRoute({ components: ["@query"] })).not.toThrow();
  });
});
