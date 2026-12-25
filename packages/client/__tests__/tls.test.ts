/**
 * The `tls` option (mTLS plan PR-T5): the client's, a route's and a call's
 * TLS options reach Bun's `fetch` as its `tls` init member, so a client
 * presents a certificate to a server that requires one and trusts a private
 * CA. Against real handshakes on a throwaway CA (`testCa()`), on port 0:
 *
 * - an echo server on `node:tls` answers with the common name of the
 *   certificate the client presented, so each test sees *which* identity
 *   reached it, not only that one did;
 * - a `Bun.serve` listener built with @bunnery/common's `mtls()`.
 *
 * Every success has its negative control: without the certificate (or
 * without the CA) the same call fails. Outside Bun (a `node:vm` context with
 * no `Bun` global, running the browser bundle) the option is refused, and
 * the same client without it works.
 */
import { createServer } from "node:tls";
import type { TLSSocket } from "node:tls";
import { createContext, runInContext } from "node:vm";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { noopLogger } from "@bunnery/common";
import { mtls, withRoots } from "@bunnery/common/mtls";
import { testCa } from "@bunnery/common/mtls/testing";
import type {
  ClientError,
  ClientFetchInit,
  ClientTlsOptions,
} from "../lib/index";
import { createClient, NetworkError } from "../lib/index";

interface Routes {
  "GET /who": { responses: { 200: { cn: string } } };
  "POST /who": { body: { n: number }; responses: { 200: { cn: string } } };
  "GET /other": { responses: { 200: { cn: string } } };
}

/** The flags of a client that sets `throwOnError: true`. */
interface Throwing {
  throwOnError: true;
}

const ca = testCa();
const serverCert = ca.server();
const alpha = ca.client("alpha");
const beta = ca.client("beta");
const foreign = testCa({ name: "Foreign CA" });
const stranger = foreign.client("stranger");

/** Presents `who` and trusts the test CA alone. */
const as = (who: { cert: string; key: string }): ClientTlsOptions => ({
  ca: ca.cert,
  cert: who.cert,
  key: who.key,
});

/** A TLS server requiring a client certificate of the test CA; answers `{ cn }` of the one presented. */
const echo = createServer(
  {
    cert: serverCert.cert,
    key: serverCert.key,
    ca: ca.cert,
    requestCert: true,
    rejectUnauthorized: true,
  },
  (socket: TLSSocket) => {
    const cn = String(socket.getPeerCertificate()?.subject?.CN);
    socket.once("data", () => {
      const body = JSON.stringify({ cn });
      socket.end(
        `HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: ${body.length}\r\nconnection: close\r\n\r\n${body}`,
      );
    });
  },
);
let base = "";

beforeAll(async () => {
  await new Promise<void>((resolve) => echo.listen(0, "127.0.0.1", resolve));
  base = `https://127.0.0.1:${(echo.address() as { port: number }).port}`;
});
afterAll(() => {
  echo.close();
  ca.cleanup();
  foreign.cleanup();
});

/** The client's `NetworkError`, or what the call resolved to. */
const failure = (call: Promise<unknown>): Promise<unknown> =>
  call.then(
    (value) => value,
    (error: unknown) => error,
  );

describe("the client's tls", () => {
  it("presents its certificate to a server that requires one", async () => {
    const api = createClient<Routes, Throwing>({
      baseUrl: base,
      tls: as(alpha),
      throwOnError: true,
      retry: false,
    });
    expect(await api.get("/who")).toEqual({ cn: "alpha" });
    // A body travels with the TLS options (the request is passed whole).
    expect(await api.post("/who", { body: { n: 1 } })).toEqual({
      cn: "alpha",
    });
  });

  it("is refused without a certificate, and without the CA (negative controls)", async () => {
    const noCert = createClient<Routes>({
      baseUrl: base,
      tls: { ca: ca.cert },
      retry: false,
    });
    expect(await failure(noCert.get("/who"))).toBeInstanceOf(NetworkError);
    const noTls = createClient<Routes>({ baseUrl: base, retry: false });
    expect(await failure(noTls.get("/who"))).toBeInstanceOf(NetworkError);
    // A certificate of another CA: the server refuses it.
    const other = createClient<Routes>({
      baseUrl: base,
      tls: { ca: ca.cert, cert: stranger.cert, key: stranger.key },
      retry: false,
    });
    expect(await failure(other.get("/who"))).toBeInstanceOf(NetworkError);
  });

  it("verifies the server against withRoots(), the public roots plus the private CA", async () => {
    const api = createClient<Routes, Throwing>({
      baseUrl: base,
      tls: { ca: withRoots(ca.cert), cert: alpha.cert, key: alpha.key },
      throwOnError: true,
      retry: false,
    });
    expect(await api.get("/who")).toEqual({ cn: "alpha" });
    // control: the public roots alone do not verify the private CA's server
    const publicOnly = createClient<Routes>({
      baseUrl: base,
      tls: { ca: withRoots([]), cert: alpha.cert, key: alpha.key },
      retry: false,
    });
    expect(await failure(publicOnly.get("/who"))).toBeInstanceOf(NetworkError);
  });

  it("checks the server's certificate against serverName", async () => {
    // The server's certificate names localhost as well as 127.0.0.1.
    const right = createClient<Routes, Throwing>({
      baseUrl: base,
      tls: { ...as(alpha), serverName: "localhost" },
      throwOnError: true,
      retry: false,
    });
    expect(await right.get("/who")).toEqual({ cn: "alpha" });
    const wrong = createClient<Routes>({
      baseUrl: base,
      tls: { ...as(alpha), serverName: "elsewhere.example" },
      retry: false,
    });
    expect(await failure(wrong.get("/who"))).toBeInstanceOf(NetworkError);
  });
});

describe("a route's and a call's tls", () => {
  it("replace the client's: two identities in one client, each presenting its own", async () => {
    const api = createClient<Routes, Throwing>({
      baseUrl: base,
      tls: as(alpha),
      routes: { "GET /other": { tls: as(beta) } },
      throwOnError: true,
      retry: false,
    });
    const seen: string[] = [];
    for (let round = 0; round < 2; round++) {
      seen.push((await api.get("/who")).cn);
      seen.push((await api.get("/other")).cn);
      seen.push((await api.get("/who", { tls: as(beta) })).cn);
      seen.push((await api.get("/other", { tls: as(alpha) })).cn);
    }
    expect(seen).toEqual([
      "alpha",
      "beta",
      "beta",
      "alpha",
      "alpha",
      "beta",
      "beta",
      "alpha",
    ]);
  });

  it("are not merged with the client's: a call's tls without a certificate presents none", async () => {
    const api = createClient<Routes>({
      baseUrl: base,
      tls: as(alpha),
      retry: false,
    });
    expect(
      await failure(api.get("/who", { tls: { ca: ca.cert } })),
    ).toBeInstanceOf(NetworkError);
    // control: the client's own still works on the same client
    expect(await api.get("/who", { throwOnError: true })).toEqual({
      cn: "alpha",
    });
  });

  it("gives a client without tls of its own a certificate for one call", async () => {
    const api = createClient<Routes>({ baseUrl: base, retry: false });
    expect(
      await api.get("/who", { tls: as(beta), throwOnError: true }),
    ).toEqual({ cn: "beta" });
  });
});

describe("a Bun.serve listener built with mtls()", () => {
  it("is reached with the client's certificate, and refuses the call without it", async () => {
    const served = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      tls: mtls({
        cert: serverCert.cert,
        key: serverCert.key,
        clientCa: ca.cert,
        logger: noopLogger,
      }),
      fetch: () => Response.json({ cn: "listener" }),
    });
    try {
      const url = `https://127.0.0.1:${served.port}`;
      const api = createClient<Routes, Throwing>({
        baseUrl: url,
        tls: as(alpha),
        throwOnError: true,
        retry: false,
      });
      expect(await api.get("/who")).toEqual({ cn: "listener" });
      const anonymous = createClient<Routes>({
        baseUrl: url,
        tls: { ca: ca.cert },
        retry: false,
      });
      expect(await failure(anonymous.get("/who"))).toBeInstanceOf(NetworkError);
    } finally {
      await served.stop(true);
    }
  });
});

describe("with a custom fetch", () => {
  /** A fetch recording what it receives; answers 503 the first `fail` times, then 200. */
  function recording(fail = 0) {
    const calls: { args: number; init: ClientFetchInit | undefined }[] = [];
    const fetch = (...args: [Request, ClientFetchInit?]) => {
      calls.push({ args: args.length, init: args[1] });
      return Promise.resolve(
        calls.length <= fail
          ? new Response(null, { status: 503 })
          : Response.json({ cn: "mock" }),
      );
    };
    return { fetch, calls };
  }

  it("receives the call's tls as a second argument, on every attempt", async () => {
    const tls = as(alpha);
    const mock = recording(1);
    const api = createClient<Routes, Throwing>({
      baseUrl: "http://in-process",
      fetch: mock.fetch,
      tls,
      retry: { attempts: 1, baseMs: 0, jitter: 0 },
      logger: { warn: () => {}, error: () => {}, debug: () => {} },
      throwOnError: true,
    });
    expect(await api.get("/who")).toEqual({ cn: "mock" });
    expect(mock.calls).toHaveLength(2);
    for (const call of mock.calls) expect(call.init?.tls).toBe(tls);
    const own = as(beta);
    await api.get("/who", { tls: own });
    expect(mock.calls[2]!.init?.tls).toBe(own);
  });

  it("is called with the request alone when there is no tls, as before", async () => {
    const mock = recording();
    const api = createClient<Routes>({
      baseUrl: "http://in-process",
      fetch: mock.fetch,
    });
    await api.get("/who");
    expect(mock.calls).toEqual([{ args: 1, init: undefined }]);
  });

  it("that hands the init on to Bun's fetch reaches the mTLS server; one that drops it does not", async () => {
    const forwarding = createClient<Routes, Throwing>({
      baseUrl: base,
      fetch: (request, init) => fetch(request, init),
      tls: as(beta),
      throwOnError: true,
      retry: false,
    });
    expect(await forwarding.get("/who")).toEqual({ cn: "beta" });
    // control: a custom fetch that ignores the init presents no certificate
    const dropping = createClient<Routes>({
      baseUrl: base,
      fetch: (request) => fetch(request),
      tls: as(beta),
      retry: false,
    });
    expect(await failure(dropping.get("/who"))).toBeInstanceOf(NetworkError);
  });

  it("a middleware's replacement request is the one sent, with the tls", async () => {
    const api = createClient<Routes, Throwing>({
      baseUrl: base,
      tls: as(alpha),
      throwOnError: true,
      retry: false,
      middleware: [
        (ctx, next) => {
          ctx.request = new Request(ctx.request, {
            headers: { "x-replaced": "1" },
          });
          return next();
        },
      ],
    });
    expect(await api.get("/who")).toEqual({ cn: "alpha" });
  });
});

describe("outside Bun (a browser)", () => {
  /** The browser bundle of the entry, run in a `node:vm` context: fetch's globals, and no `Bun`. */
  let browser: {
    createClient: typeof createClient;
    ClientError: typeof ClientError;
  };

  beforeAll(async () => {
    const built = await Bun.build({
      entrypoints: [join(import.meta.dir, "..", "lib", "index.ts")],
      target: "browser",
      format: "cjs",
    });
    if (!built.success) throw new AggregateError(built.logs, "build failed");
    const code = await built.outputs[0]!.text();
    const context = createContext({
      Request,
      Response,
      Headers,
      URL,
      AbortController,
      AbortSignal,
      setTimeout,
      clearTimeout,
      console,
      // A browser has `crypto`: the client makes request ids and idempotency keys with it.
      crypto,
      fetch: () => Promise.resolve(Response.json({ cn: "page" })),
      module: { exports: {} },
    });
    runInContext(
      `(function (module, exports) {${code}\n})(module, module.exports)`,
      context,
    );
    browser = (context as { module: { exports: typeof browser } }).module
      .exports;
    expect(runInContext("typeof Bun", context)).toBe("undefined");
  });

  it("refuses the client's tls at createClient()", () => {
    expect(() => browser.createClient<Routes>({ tls: as(alpha) })).toThrow(
      browser.ClientError,
    );
    expect(() => browser.createClient<Routes>({ tls: as(alpha) })).toThrow(
      "createClient(): tls is a Bun option, and this runtime is not Bun",
    );
  });

  it("refuses a route's tls at createClient(), naming the route", () => {
    let thrown: unknown;
    try {
      browser.createClient<Routes>({
        routes: { "GET /other": { tls: as(beta) } },
      });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(browser.ClientError);
    expect((thrown as ClientError).message).toBe(
      "GET /other: tls is a Bun option, and this runtime is not Bun",
    );
    expect((thrown as ClientError).key).toBe("GET /other");
  });

  it("refuses a call's tls before sending it, and the same call without works (negative control)", async () => {
    let sent = 0;
    const api = browser.createClient<Routes, Throwing>({
      baseUrl: "https://api.example",
      fetch: () => {
        sent++;
        return Promise.resolve(Response.json({ cn: "page" }));
      },
      throwOnError: true,
    });
    const refused = await failure(api.get("/who", { tls: as(alpha) }));
    expect(refused).toBeInstanceOf(browser.ClientError);
    expect((refused as ClientError).key).toBe("GET /who");
    expect(sent).toBe(0);
    expect(await api.get("/who")).toEqual({ cn: "page" });
    expect(sent).toBe(1);
  });
});
