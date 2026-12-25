/**
 * `@bunnery/nest/mtls` on a real Nest application: `@ClientCertificate()`
 * and `ClientCertificateGuard` over @bunnery/common's sources, a trusted
 * proxy's header (`forwardedClientCertificate()` through `app.use()`) and the
 * adapter's own listener (`mtls()` in its `server.tls`, with real handshakes
 * against a throwaway CA), and `rotateListener()` on the Nest adapter.
 *
 * `reflect-metadata` is imported last per the import-sort rule.
 */
import type { BunResponse } from "@bunnery/common";
import type { IssuedCertificate, TestCa } from "@bunnery/common/mtls/testing";
import type {
  ArgumentsHost,
  ExceptionFilter,
  INestApplication,
} from "@nestjs/common";
import { ConfigError, noopLogger } from "@bunnery/common";
import {
  forwardedClientCertificate,
  mtls,
  rotateListener,
} from "@bunnery/common/mtls";
import { testCa } from "@bunnery/common/mtls/testing";
import { Catch, Controller, Get, Module, UseGuards } from "@nestjs/common";
import { APP_FILTER, NestFactory } from "@nestjs/core";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";
import { X509Certificate } from "node:crypto";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";
import { ClientCertificate, ClientCertificateGuard } from "../lib/mtls";
import "reflect-metadata";

let ca: TestCa;
let foreign: TestCa;
let serverCert: IssuedCertificate;
let billing: IssuedCertificate;
let orders: IssuedCertificate;
let rogue: IssuedCertificate;

/** The billing client's thumbprint, read per request, once the CA exists. */
const billingThumbprint = () => billing.thumbprint;

const BILLING_URI = "spiffe://example.test/billing-api";
const PROXY = "10.0.0.4";
const HEADER = "x-client-cert-sha256";

beforeAll(() => {
  ca = testCa();
  foreign = testCa({ name: "Other CA" });
  serverCert = ca.server();
  billing = ca.client("billing-api", { uris: [BILLING_URI] });
  orders = ca.client("orders-api");
  rogue = foreign.client("rogue");
});
afterAll(() => {
  ca.cleanup();
  foreign.cleanup();
});

/** How many times each guarded handler ran. */
const reached: Record<string, number> = {};
const reach = (name: string) => {
  reached[name] = (reached[name] ?? 0) + 1;
  return name;
};

@Controller()
class CertificateController {
  @Get("who")
  who(@ClientCertificate() certificate: ClientCertificate | undefined) {
    return certificate === undefined
      ? { certificate: null }
      : {
          source: certificate.source,
          thumbprint: certificate.thumbprint ?? null,
          uris: certificate.uris,
        };
  }

  @Get("open")
  open() {
    return reach("open");
  }

  @Get("any")
  @UseGuards(ClientCertificateGuard)
  any(@ClientCertificate() certificate: ClientCertificate) {
    reach("any");
    return { source: certificate.source };
  }

  @Get("billing")
  @UseGuards(
    new ClientCertificateGuard({ thumbprints: () => [billingThumbprint()] }),
  )
  billing() {
    return reach("billing");
  }

  @Get("by-uri")
  @UseGuards(new ClientCertificateGuard({ uris: [BILLING_URI] }))
  byUri() {
    return reach("by-uri");
  }

  @Get("async")
  @UseGuards(
    new ClientCertificateGuard({
      thumbprints: async () => new Set([billingThumbprint()]),
    }),
  )
  async() {
    return reach("async");
  }

  @Get("throws")
  @UseGuards(
    new ClientCertificateGuard({
      match: () => {
        throw new Error("registry unavailable");
      },
    }),
  )
  throws() {
    return reach("throws");
  }
}

/** Reshapes every error it sees, as an application's catch-all filter does. */
@Catch()
class EverythingFilter implements ExceptionFilter {
  /** The message of every error the filter saw. */
  static seen: string[] = [];

  catch(error: unknown, host: ArgumentsHost) {
    EverythingFilter.seen.push((error as Error).message);
    host
      .switchToHttp()
      .getResponse<BunResponse>()
      .status(599)
      .json({ reshaped: (error as Error).message });
  }
}

/** A module over {@link CertificateController}, with {@link EverythingFilter} when asked. */
function moduleFor(withFilter = false) {
  @Module({
    controllers: [CertificateController],
    providers: withFilter
      ? [{ provide: APP_FILTER, useClass: EverythingFilter }]
      : [],
  })
  class AppModule {}
  return AppModule;
}

const apps: INestApplication[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
  for (const key of Object.keys(reached)) delete reached[key];
});

/** A started app behind a proxy at {@link PROXY} that sends {@link HEADER}. */
async function behindProxy(
  options: { withFilter?: boolean; forwarded?: boolean } = {},
) {
  const adapter = new BunHttpAdapter(0);
  const app = await NestFactory.create(moduleFor(options.withFilter), adapter, {
    logger: false,
    abortOnError: false,
  });
  apps.push(app);
  if (options.forwarded !== false) {
    app.use(
      forwardedClientCertificate({
        from: { header: HEADER, thumbprint: true },
        proxies: [PROXY],
      }),
    );
  }
  await app.init();
  return adapter;
}

/** `path` asked through `adapter`, from `peer`, with the forwarded thumbprint `thumbprint`. */
async function ask(
  adapter: BunHttpAdapter,
  path: string,
  thumbprint?: string,
  peer = PROXY,
) {
  const response = await adapter.fetch(path, {
    remoteAddress: peer,
    headers: thumbprint === undefined ? {} : { [HEADER]: thumbprint },
  });
  const text = await response.text();
  return {
    status: response.status,
    type: response.headers.get("content-type"),
    cache: response.headers.get("cache-control"),
    body: (response.headers.get("content-type")?.includes("json") === true
      ? JSON.parse(text)
      : text) as unknown,
  };
}

describe("behind a proxy: forwardedClientCertificate() on app.use()", () => {
  it("gives @ClientCertificate() the proxy's certificate, and nothing from any other peer", async () => {
    const adapter = await behindProxy();
    expect((await ask(adapter, "/who", billing.thumbprint)).body).toEqual({
      source: "proxy",
      thumbprint: billing.thumbprint,
      uris: [],
    });
    expect((await ask(adapter, "/who")).body).toEqual({ certificate: null });
    // The same header from a peer that is not the proxy is not believed.
    expect(
      (await ask(adapter, "/who", billing.thumbprint, "203.0.113.9")).body,
    ).toEqual({ certificate: null });
  });

  it("control: without the middleware nothing is believed, the header notwithstanding", async () => {
    const adapter = await behindProxy({ forwarded: false });
    expect((await ask(adapter, "/who", billing.thumbprint)).body).toEqual({
      certificate: null,
    });
  });

  it("lets a matching certificate through ClientCertificateGuard, by thumbprint", async () => {
    const adapter = await behindProxy();
    const ok = await ask(adapter, "/billing", billing.thumbprint);
    expect(ok.status).toBe(200);
    expect(reached.billing).toBe(1);
  });

  it("refuses no certificate with 401 client-certificate-required, before the handler", async () => {
    const adapter = await behindProxy();
    const refused = await ask(adapter, "/billing");
    expect(refused).toEqual({
      status: 401,
      type: "application/problem+json; charset=utf-8",
      cache: "no-store",
      body: {
        type: "urn:bun-common:error:client-certificate-required",
        title: "Client certificate required",
        status: 401,
        code: "client-certificate-required",
        detail: "This route requires a client certificate.",
      },
    });
    expect(reached.billing).toBeUndefined();
  });

  it("refuses a certificate that matches nothing with 401 client-certificate-unknown", async () => {
    const adapter = await behindProxy();
    const refused = await ask(adapter, "/billing", orders.thumbprint);
    expect(refused.status).toBe(401);
    expect((refused.body as { code: string }).code).toBe(
      "client-certificate-unknown",
    );
    expect(reached.billing).toBeUndefined();
  });

  it("control: the same route without the guard reaches its handler with no certificate", async () => {
    const adapter = await behindProxy();
    expect((await ask(adapter, "/open")).status).toBe(200);
    expect(reached.open).toBe(1);
  });

  it("builds @UseGuards(ClientCertificateGuard) with no options: any believed certificate passes", async () => {
    const adapter = await behindProxy();
    expect(await ask(adapter, "/any", orders.thumbprint)).toMatchObject({
      status: 200,
      body: { source: "proxy" },
    });
    expect((await ask(adapter, "/any")).status).toBe(401);
    expect(reached.any).toBe(1);
  });

  it("matches a thumbprints function that answers a promise", async () => {
    const adapter = await behindProxy();
    expect((await ask(adapter, "/async", billing.thumbprint)).status).toBe(200);
    const refused = await ask(adapter, "/async", orders.thumbprint);
    expect((refused.body as { code: string }).code).toBe(
      "client-certificate-unknown",
    );
    expect(reached.async).toBe(1);
  });

  it("matches by URI subject alternative name, which a thumbprint-only header cannot carry", async () => {
    const adapter = await behindProxy();
    expect(
      (
        (await ask(adapter, "/by-uri", billing.thumbprint)).body as {
          code: string;
        }
      ).code,
    ).toBe("client-certificate-unknown");
    expect(reached["by-uri"]).toBeUndefined();
  });

  it("writes the refusal itself, so a catch-all exception filter does not reshape it", async () => {
    EverythingFilter.seen = [];
    const adapter = await behindProxy({ withFilter: true });
    const refused = await ask(adapter, "/billing");
    expect(refused.status).toBe(401);
    expect((refused.body as { code: string }).code).toBe(
      "client-certificate-required",
    );
    expect(EverythingFilter.seen).toEqual([]);
    // Control: the filter is there, and answers what is thrown.
    const thrown = await ask(adapter, "/throws", billing.thumbprint);
    expect(thrown).toMatchObject({
      status: 599,
      body: { reshaped: "registry unavailable" },
    });
    expect(EverythingFilter.seen).toEqual(["registry unavailable"]);
    expect(reached.throws).toBeUndefined();
  });

  it("answers a match that throws through Nest's exception layer (500 without a filter)", async () => {
    const adapter = await behindProxy();
    expect((await ask(adapter, "/throws", billing.thumbprint)).status).toBe(
      500,
    );
    expect(reached.throws).toBeUndefined();
  });
});

describe("a certificate an in-process caller vouches for (fetch's clientCertificate)", () => {
  it("reaches @ClientCertificate() with its URIs, and the URI guard lets it through", async () => {
    const adapter = await behindProxy();
    const certificate = new X509Certificate(billing.cert);
    const who = await adapter.fetch("/who", { clientCertificate: certificate });
    expect(await who.json()).toEqual({
      source: "front",
      thumbprint: billing.thumbprint,
      uris: [BILLING_URI],
    });
    const byUri = await adapter.fetch("/by-uri", {
      clientCertificate: certificate,
    });
    expect(byUri.status).toBe(200);
    const other = await adapter.fetch("/by-uri", {
      clientCertificate: new X509Certificate(orders.cert),
    });
    expect(other.status).toBe(401);
    expect(reached["by-uri"]).toBe(1);
  });
});

describe("ClientCertificateGuard's setup and contexts", () => {
  it("refuses a thumbprint that does not read as one, at construction", () => {
    expect(
      () => new ClientCertificateGuard({ thumbprints: ["not-a-thumbprint"] }),
    ).toThrow(ConfigError);
  });

  it("throws on a context other than HTTP, never letting it through", () => {
    const guard = new ClientCertificateGuard();
    const context = {
      getType: () => "ws",
      getClass: () => CertificateController,
      getHandler: () => ({ name: "any" }),
    };
    expect(() => guard.canActivate(context as never)).toThrow(
      'ClientCertificateGuard on CertificateController.any: it checks HTTP requests only, not a "ws" context',
    );
  });
});

/** The outcome of one TLS request: its status and body, or the error's code. */
type Outcome = { status: number; body: string } | { error: string };

/** `url` over TLS trusting the test CA, presenting `client` when given. */
async function tlsFetch(
  url: string,
  client?: IssuedCertificate,
): Promise<Outcome> {
  try {
    const response = await fetch(url, {
      keepalive: false,
      tls: {
        ca: ca.cert,
        ...(client === undefined ? {} : { cert: client.cert, key: client.key }),
      },
    } as RequestInit);
    return { status: response.status, body: await response.text() };
  } catch (error) {
    return {
      error: String((error as { code?: string }).code ?? (error as Error).name),
    };
  }
}

/** A Nest app listening over TLS with `tls`, on port 0. */
async function listening(tls: unknown, reusePort = false) {
  const adapter = new BunHttpAdapter(0, {
    server: { tls, ...(reusePort ? { reusePort } : {}) } as never,
  });
  const app = await NestFactory.create(moduleFor(), adapter, {
    logger: false,
    abortOnError: false,
  });
  apps.push(app);
  await app.listen(0);
  const port = adapter.getBunServer()!.port;
  return { app, adapter, base: `https://127.0.0.1:${port}` };
}

describe("listening with mtls() in the adapter's server.tls", () => {
  it("admits a trusted client and reports source listener, with no thumbprint", async () => {
    const { base } = await listening(
      mtls({
        cert: serverCert.cert,
        key: serverCert.key,
        clientCa: ca.cert,
        logger: noopLogger,
      }),
    );
    const who = await tlsFetch(`${base}/who`, billing);
    expect(who).toEqual({
      status: 200,
      body: JSON.stringify({ source: "listener", thumbprint: null, uris: [] }),
    });
    expect(await tlsFetch(`${base}/any`, billing)).toEqual({
      status: 200,
      body: JSON.stringify({ source: "listener" }),
    });
  });

  it("refuses a client without a certificate, or from another CA, at the handshake", async () => {
    const { base } = await listening(
      mtls({
        cert: serverCert.cert,
        key: serverCert.key,
        clientCa: ca.cert,
        logger: noopLogger,
      }),
    );
    expect("error" in (await tlsFetch(`${base}/who`))).toBe(true);
    expect("error" in (await tlsFetch(`${base}/who`, rogue))).toBe(true);
  });

  it("refuses a thumbprint rule over a listener-verified request, which has no thumbprint", async () => {
    const { base } = await listening(
      mtls({
        cert: serverCert.cert,
        key: serverCert.key,
        clientCa: ca.cert,
        logger: noopLogger,
      }),
    );
    const refused = await tlsFetch(`${base}/billing`, billing);
    expect(refused).toMatchObject({ status: 401 });
    expect(
      (JSON.parse((refused as { body: string }).body) as { code: string }).code,
    ).toBe("client-certificate-unknown");
    expect(reached.billing).toBeUndefined();
  });

  it("control: TLS that does not verify clients reports no certificate", async () => {
    const { base } = await listening({
      cert: serverCert.cert,
      key: serverCert.key,
      ca: ca.cert,
      requestCert: true,
      rejectUnauthorized: false,
    });
    expect(await tlsFetch(`${base}/who`)).toEqual({
      status: 200,
      body: JSON.stringify({ certificate: null }),
    });
    expect(await tlsFetch(`${base}/any`, billing)).toMatchObject({
      status: 401,
    });
  });
});

describe("rotateListener() on the Nest adapter", () => {
  it("swaps the client CA: the old CA's client is refused and the new one's admitted", async () => {
    const { adapter, base } = await listening(
      mtls({
        cert: serverCert.cert,
        key: serverCert.key,
        clientCa: ca.cert,
        logger: noopLogger,
      }),
      true,
    );
    expect(await tlsFetch(`${base}/any`, billing)).toMatchObject({
      status: 200,
    });
    const before = adapter.getBunServer();
    await rotateListener(
      adapter,
      mtls({
        cert: serverCert.cert,
        key: serverCert.key,
        clientCa: foreign.cert,
        logger: noopLogger,
      }),
    );
    expect(adapter.getBunServer()).not.toBe(before);
    expect("error" in (await tlsFetch(`${base}/any`, billing))).toBe(true);
    expect(await tlsFetch(`${base}/any`, rogue)).toEqual({
      status: 200,
      body: JSON.stringify({ source: "listener" }),
    });
  });

  it("refuses an adapter without reusePort, and one that is not listening", async () => {
    const { adapter } = await listening(
      mtls({
        cert: serverCert.cert,
        key: serverCert.key,
        clientCa: ca.cert,
        logger: noopLogger,
      }),
    );
    const next = mtls({
      cert: serverCert.cert,
      key: serverCert.key,
      clientCa: foreign.cert,
      logger: noopLogger,
    });
    await expect(rotateListener(adapter, next)).rejects.toThrow(
      "rotateListener(): the adapter must listen with server: { reusePort: true }",
    );
    await expect(rotateListener(new BunHttpAdapter(0), next)).rejects.toThrow(
      "rotateListener(): the adapter is not listening; call listen() first",
    );
  });
});
