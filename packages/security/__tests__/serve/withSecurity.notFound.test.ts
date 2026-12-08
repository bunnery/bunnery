/**
 * `./serve`'s `routeNotFound` option (#1017): which of a plain `Bun.serve`
 * handler's `404`s are route-not-found, counted as `route.notFound` for
 * counted rules and `not_found_per_minute`. Every case has its negative
 * control: without the option, or with it answering `false`, nothing bans.
 */
import { afterAll, describe, expect, it } from "bun:test";
import type { LogEvent } from "@kingsleyweb/bun-common";
import type { CrawlerResolver } from "../../lib/crawlers/verify";
import { requestSecurity } from "../../lib/http/index";
import { createSecurity } from "../../lib/index";
import type { Security, SecurityPolicy } from "../../lib/index";
import type { IntelLookup, IntelRecord } from "../../lib/intel/types";
import { cidrContains, parseAddress, parseCidr } from "../../lib/ip/address";
import { withSecurity } from "../../lib/serve/index";
import type { WithSecurityOptions } from "../../lib/serve/index";

/** Servers to stop after the file. */
const servers: Bun.Server<undefined>[] = [];
afterAll(async () => {
  await Promise.all(servers.map((server) => server.stop(true)));
});

/** Three route-not-founds in a minute ban for an hour; loopback is not internal here. */
const POLICY: SecurityPolicy = {
  internal: false,
  countedRules: [
    {
      id: "dead",
      event: "route.notFound",
      threshold: 3,
      window: "1m",
      duration: "1h",
    },
  ],
};

/** A `Bun.serve` handler. */
type Handler = (request: Request) => Response | Promise<Response>;

/** Serves `handler` behind `withSecurity` on port 0; returns its URL and engine. */
function serve(
  handler: Handler,
  options: WithSecurityOptions = {},
): { url: string; security: Security<Request> } {
  const security = createSecurity<Request>({
    policy: POLICY,
    logger: () => {},
  });
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: withSecurity(security, handler, { logger: () => {}, ...options }),
  });
  servers.push(server);
  return { url: `http://127.0.0.1:${server.port}`, security };
}

/** The statuses of a GET of each path, in turn. */
async function statuses(url: string, paths: string[]): Promise<number[]> {
  const out: number[] = [];
  for (const path of paths) {
    const response = await fetch(`${url}${path}`);
    await response.arrayBuffer();
    out.push(response.status);
  }
  return out;
}

/** Five distinct missing paths. */
const MISSING = ["/a", "/b", "/c", "/d", "/e"];

/** Always `404`. */
const notFound: Handler = () => new Response("no such route", { status: 404 });

describe("withSecurity: routeNotFound", () => {
  it("true: the handler's 404s count, so the 4th request is refused", async () => {
    const { url } = serve(notFound, { routeNotFound: true });
    expect(await statuses(url, MISSING)).toEqual([404, 404, 404, 403, 403]);
  });

  it("negative control: without the option, five 404s get through", async () => {
    const { url, security } = serve(notFound);
    expect(await statuses(url, MISSING)).toEqual([404, 404, 404, 404, 404]);
    expect(security.bans()).toEqual([]);
    // false is the same as leaving it out.
    const off = serve(notFound, { routeNotFound: false });
    expect(await statuses(off.url, MISSING)).toEqual([404, 404, 404, 404, 404]);
  });

  it("a function answering false for /records/* never bans on those", async () => {
    const records = (request: Request) =>
      !new URL(request.url).pathname.startsWith("/records/");
    const { url, security } = serve(notFound, { routeNotFound: records });
    const own = ["/records/1", "/records/2", "/records/3", "/records/4"];
    expect(await statuses(url, own)).toEqual([404, 404, 404, 404]);
    expect(security.bans()).toEqual([]);
    // The same function counts the other 404s.
    expect(await statuses(url, ["/x", "/y", "/z", "/records/5"])).toEqual([
      404, 404, 404, 403,
    ]);
    // Negative control: with true, the record 404s ban too.
    const all = serve(notFound, { routeNotFound: true });
    expect(await statuses(all.url, own)).toEqual([404, 404, 404, 403]);
  });

  it("is asked only of 404s, with the request and the answer", async () => {
    const asked: [string, number][] = [];
    const answers: Record<string, number> = {
      "/ok": 200,
      "/gone": 410,
      "/denied": 401,
      "/broken": 500,
      "/missing": 404,
    };
    const { url } = serve(
      (request) =>
        new Response("x", {
          status: answers[new URL(request.url).pathname] ?? 200,
        }),
      {
        routeNotFound: (request, response) => {
          asked.push([new URL(request.url).pathname, response.status]);
          return false;
        },
      },
    );
    expect(
      await statuses(url, ["/ok", "/gone", "/denied", "/broken", "/missing"]),
    ).toEqual([200, 410, 401, 500, 404]);
    // Negative control in the same run: the 404 was asked.
    expect(asked).toEqual([["/missing", 404]]);
  });

  it("a function that throws is logged, and the 404 is not counted", async () => {
    const errors: LogEvent[] = [];
    const security = createSecurity<Request>({
      policy: POLICY,
      logger: () => {},
    });
    const throwing = (): boolean => {
      throw new Error("lookup failed");
    };
    const handler = (routeNotFound: WithSecurityOptions["routeNotFound"]) =>
      withSecurity(security, notFound, {
        routeNotFound,
        logger: (event) => {
          if (event.level === "error") errors.push(event);
        },
      });
    const server = Bun.serve({ port: 0, fetch: handler(throwing) });
    servers.push(server);
    const url = `http://127.0.0.1:${server.port}`;
    expect(await statuses(url, MISSING)).toEqual([404, 404, 404, 404, 404]);
    expect(security.bans()).toEqual([]);
    expect(errors).toHaveLength(5);
    expect(errors[0]?.message).toContain("routeNotFound threw");
    expect(errors[0]?.error?.message).toBe("lookup failed");
    // Negative control: the same engine, a function that answers true, bans.
    const counting = Bun.serve({ port: 0, fetch: handler(() => true) });
    servers.push(counting);
    expect(
      await statuses(`http://127.0.0.1:${counting.port}`, MISSING),
    ).toEqual([404, 404, 404, 403, 403]);
  });

  it("an async handler's 404s count too, and requestSecurity() answers inside the function", async () => {
    const decisions: (string | undefined)[] = [];
    const late: Handler = async () => {
      await Bun.sleep(1);
      return new Response("no such route", { status: 404 });
    };
    const { url } = serve(late, {
      routeNotFound: (request) => {
        decisions.push(requestSecurity(request)?.decision?.action);
        return true;
      },
    });
    expect(await statuses(url, MISSING)).toEqual([404, 404, 404, 403, 403]);
    // Asked of the three 404s the handler answered, while the state was there.
    expect(decisions).toEqual(["allow", "allow", "allow"]);
    // Negative control: the same async handler without the option.
    const plain = serve(late);
    expect(await statuses(plain.url, MISSING)).toEqual([
      404, 404, 404, 404, 404,
    ]);
  });
});

describe("withSecurity: routeNotFound and a verified crawler", () => {
  const GOOGLEBOT =
    "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";
  const GOOGLE_RANGE = "66.249.64.0/19";
  const CRAWLER = "66.249.66.1";

  /** Google's crawler range, as an intel source knows it. */
  const intel: IntelLookup = {
    lookup(address): IntelRecord {
      const range = parseCidr(GOOGLE_RANGE)!;
      const parsed =
        typeof address === "string" ? parseAddress(address) : address;
      return parsed !== null && cidrContains(range, parsed)
        ? { country: "US", asn: 15169, classes: ["crawler:google", "hosting"] }
        : { classes: [] };
    },
    provides: () => ({
      country: true,
      asn: true,
      classes: new Set(["crawler:google", "hosting"]),
    }),
    ranges: (name) => (name === "crawler:google" ? [GOOGLE_RANGE] : []),
  };

  /** No real DNS. */
  const resolver: CrawlerResolver = {
    reverse: () =>
      Promise.reject(
        Object.assign(new Error("ENOTFOUND"), { code: "ENOTFOUND" }),
      ),
    lookup: () => Promise.resolve([]),
  };

  /** Ten 404s from Google's range with `userAgent`, through the handler itself. */
  async function crawl(
    userAgent: string,
  ): Promise<{ security: Security<Request>; statuses: number[] }> {
    const security = createSecurity<Request>({
      policy: POLICY,
      intel,
      resolver,
      logger: () => {},
    });
    const handler = withSecurity(security, notFound, {
      routeNotFound: true,
      logger: () => {},
    });
    const server = { requestIP: () => ({ address: CRAWLER }) };
    const statuses: number[] = [];
    for (let i = 0; i < 10; i++) {
      const request = new Request(`http://x.test/gone/${i}`, {
        headers: { "user-agent": userAgent },
      });
      statuses.push((await handler(request, server)).status);
    }
    await security.flush();
    return { security, statuses };
  }

  it("is still exempt: its 404s are not counted", async () => {
    const { security, statuses } = await crawl(GOOGLEBOT);
    // Every request reached the handler and was answered 404, none banned.
    expect(statuses).toEqual(Array.from({ length: 10 }, () => 404));
    expect(security.bans()).toEqual([]);
  });

  it("negative control: the same address without the crawler's User-Agent is banned", async () => {
    const { security, statuses } = await crawl("curl/8");
    expect(statuses.slice(0, 4)).toEqual([404, 404, 404, 403]);
    expect(security.bans()).toHaveLength(1);
  });
});
