/**
 * HTTPS on a Nest app: Nest's `httpsOptions` served as `Bun.serve`'s `tls`
 * (#1428), what `httpsOptions` cannot carry refused at `app.listen()`, and
 * `app.getUrl()` answering `https://` for the adapter's own `server: { tls }`
 * too (#1429), with real handshakes against a throwaway CA.
 *
 * `reflect-metadata` is imported last per the import-sort rule.
 */
import type { IssuedCertificate, TestCa } from "@bunnery/common/mtls/testing";
import type { INestApplication, NestApplicationOptions } from "@nestjs/common";
import { ConfigError } from "@bunnery/common";
import { testCa } from "@bunnery/common/mtls/testing";
import { Controller, Get, Module } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "bun:test";
import { Buffer } from "node:buffer";
import { Server as TlsServer } from "node:tls";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";
import { readHttpsOptions } from "../lib/httpsOptions";
import "reflect-metadata";

/** Whether this Nest's `getUrl()` asks the server for its scheme (12.3.0 and later). */
const readsServer = Bun.semver.satisfies(
  (
    (await import("@nestjs/core/package.json", { with: { type: "json" } }))
      .default as { version: string }
  ).version,
  ">=12.3.0",
);

let ca: TestCa;
let server: IssuedCertificate;
let client: IssuedCertificate;

beforeAll(() => {
  ca = testCa();
  server = ca.server();
  client = ca.client("billing-api");
});
afterAll(() => {
  ca.cleanup();
});

@Controller()
class HelloController {
  @Get()
  hello() {
    return "hello";
  }
}

@Module({ controllers: [HelloController] })
class HelloModule {}

const apps: INestApplication[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

/** A Nest app over `adapter` with `options`, listening on port 0. */
async function listening(
  options: NestApplicationOptions,
  adapter = new BunHttpAdapter(),
): Promise<INestApplication> {
  const app = await NestFactory.create(HelloModule, adapter, {
    logger: false,
    ...options,
  });
  apps.push(app);
  await app.listen(0, "127.0.0.1");
  return app;
}

/** A GET of `/` over `scheme` on `app`'s port: the status and body, or the error's code. */
async function over(
  scheme: "https" | "http",
  app: INestApplication,
  withClient = false,
): Promise<string> {
  const port = new URL(await app.getUrl()).port;
  try {
    const response = await fetch(`${scheme}://127.0.0.1:${port}/`, {
      keepalive: false,
      tls: {
        ca: ca.cert,
        ...(withClient ? { cert: client.cert, key: client.key } : {}),
      },
    } as RequestInit);
    return `${response.status} ${await response.text()}`;
  } catch (error) {
    return String((error as { code?: string }).code ?? (error as Error).name);
  }
}

describe("httpsOptions on BunHttpAdapter", () => {
  it("serves HTTPS from NestFactory.create(…, { httpsOptions }), and getUrl() says https", async () => {
    const app = await listening({
      httpsOptions: { key: server.key, cert: server.cert },
    });
    expect(await app.getUrl()).toStartWith("https://127.0.0.1:");
    expect(await over("https", app)).toBe("200 hello");
    expect(await over("http", app)).not.toBe("200 hello");
  });

  it("takes Buffers, and passes requestCert, rejectUnauthorized and ca on (mutual TLS)", async () => {
    const app = await listening({
      httpsOptions: {
        key: Buffer.from(server.key),
        cert: Buffer.from(server.cert),
        ca: ca.cert,
        requestCert: true,
        rejectUnauthorized: true,
      },
    });
    expect(await over("https", app, true)).toBe("200 hello");
    expect(await over("https", app, false)).not.toBe("200 hello");
  });

  it("without httpsOptions, serves plain HTTP as before, and getUrl() says http", async () => {
    const app = await listening({});
    expect(await app.getUrl()).toStartWith("http://127.0.0.1:");
    expect(await over("http", app)).toBe("200 hello");
  });

  it("refuses at app.listen() what Bun.serve cannot take, naming server: { tls }", async () => {
    const refusals: [NestApplicationOptions["httpsOptions"], string][] = [
      [
        { pfx: Buffer.from("not used"), passphrase: "change-me" },
        "httpsOptions: pfx cannot be passed to Bun.serve, which takes key, cert, ca, passphrase, requestCert, rejectUnauthorized from httpsOptions; pass Bun's own TLS options as new BunHttpAdapter(0, { server: { tls } }) instead",
      ],
      [
        {
          key: server.key,
          cert: server.cert,
          ciphers: "TLS_AES_256_GCM_SHA384",
          SNICallback: () => {},
        },
        "httpsOptions: ciphers, SNICallback cannot be passed to Bun.serve",
      ],
      [
        {
          key: [{ pem: server.key, passphrase: "change-me" }],
          cert: server.cert,
        },
        "httpsOptions.key: Bun.serve takes a PEM string, a Buffer or a list of them, not a KeyObject or { pem, passphrase }",
      ],
      [
        { cert: server.cert },
        "httpsOptions: a server needs both key and cert, and key is missing",
      ],
    ];
    for (const [httpsOptions, message] of refusals) {
      const app = await NestFactory.create(HelloModule, new BunHttpAdapter(), {
        logger: false,
        httpsOptions,
      });
      apps.push(app);
      const refused = await app.listen(0, "127.0.0.1").then(
        () => undefined,
        (error: unknown) => error,
      );
      expect(refused, message).toBeInstanceOf(ConfigError);
      expect((refused as Error).message).toStartWith(message);
    }
  });

  it("refuses httpsOptions beside the adapter's server: { tls }: TLS is given once", async () => {
    const adapter = new BunHttpAdapter(0, {
      server: { tls: { key: server.key, cert: server.cert } },
    });
    const app = await NestFactory.create(HelloModule, adapter, {
      logger: false,
      httpsOptions: { key: server.key, cert: server.cert },
    });
    apps.push(app);
    const refused = await app.listen(0, "127.0.0.1").then(
      () => undefined,
      (error: unknown) => error,
    );
    expect(refused).toBeInstanceOf(ConfigError);
    expect((refused as Error).message).toBe(
      "httpsOptions: TLS is set twice, as NestFactory.create(…, { httpsOptions }) and as the adapter's server: { tls }; give one of them",
    );
  });

  it("ignores fields set to undefined, as a spread config leaves them", () => {
    expect(
      readHttpsOptions(
        { key: "k", cert: "c", pfx: undefined, ca: undefined },
        undefined,
      ),
    ).toEqual({ key: "k", cert: "c" });
    expect(readHttpsOptions(undefined, undefined)).toBeUndefined();
  });
});

describe("getUrl() with the adapter's server: { tls }", () => {
  it("reports https:// on Nest 12.3 and later, whose scheme is the server's instanceof tls.Server (http:// before it)", async () => {
    const app = await listening(
      {},
      new BunHttpAdapter(0, {
        server: { tls: { key: server.key, cert: server.cert } },
      }),
    );
    expect(app.getHttpServer() instanceof TlsServer).toBe(true);
    // 11.x and 12 before 12.3 read only httpsOptions (the first describe
    // covers it there); 12.3 and later read the server.
    expect(await app.getUrl()).toStartWith(
      readsServer ? "https://127.0.0.1:" : "http://127.0.0.1:",
    );
    expect(await over("https", app)).toBe("200 hello");
  });

  it("a server without TLS is no tls.Server", async () => {
    const app = await listening({});
    expect(app.getHttpServer() instanceof TlsServer).toBe(false);
  });
});
