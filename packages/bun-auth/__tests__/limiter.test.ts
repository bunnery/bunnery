/**
 * The rate-limit warning (plan §8.4, Q3): once, when better-auth's own
 * limiter is on and a limit of bun-security (or a bun-common `throttle()`)
 * also counted the request; not when bun-security only checked it
 * (kingsloob1/bun-node#974). bun-auth never turns either off. On a plain
 * `Bun.serve` too, `withAuth` under bun-security's `withSecurity`
 * (kingsloob1/bun-node#986).
 */
import type { BunRequest } from "@kingsleyweb/bun-common";
import type { SecurityPolicy } from "@kingsleyweb/bun-security";
import {
  BunHttpAdapter,
  createTestLogger,
  throttle,
} from "@kingsleyweb/bun-common";
import { createSecurity } from "@kingsleyweb/bun-security";
import { installSecurity } from "@kingsleyweb/bun-security/http";
import { withSecurity } from "@kingsleyweb/bun-security/serve";
import { afterAll, describe, expect, it, setDefaultTimeout } from "bun:test";
import { mountAuth } from "../lib";
import { createLimiterCheck, loadRequestSecurity } from "../lib/limiter";
import { authSignInProfiles } from "../lib/security";
import { withAuth } from "../lib/serve";
import {
  jsonPost,
  makePlainAuth,
  ORIGIN,
  PASSWORD,
  warningsIn,
} from "./helpers";

// Every case signs up or in through better-auth, whose scrypt hashing is
// CPU-bound: on a loaded machine one case outlasted bun:test's 5 s (seed
// 797066127 at a load of 161).
setDefaultTimeout(30_000);

const ON = { enabled: true, storage: "database" } as const;

/** An adapter, optionally under bun-security, with better-auth mounted. */
async function appWith(rateLimit: { enabled: boolean }, withSecurity: boolean) {
  const { logger, events } = createTestLogger();
  const app = new BunHttpAdapter(0, { logger });
  if (withSecurity) {
    await installSecurity(
      app,
      createSecurity<BunRequest>({
        policy: {},
        secret: "a-test-secret-of-at-least-thirty-two-bytes",
        logger: () => {},
      }),
      { logger: () => {} },
    );
  }
  const auth = makePlainAuth({ rateLimit: { ...ON, ...rateLimit } });
  mountAuth(app, auth);
  return { app, auth, events };
}

/** Two wrong sign-ins through `app`, from an address (a limit by address counts nobody without one). */
async function twoSignIns(app: BunHttpAdapter): Promise<void> {
  for (let i = 0; i < 2; i++) {
    await app.fetch(`${ORIGIN}/api/auth/sign-in/email`, {
      ...jsonPost({ email: "nobody@example.test", password: PASSWORD }),
      remoteAddress: "198.51.100.7",
    });
  }
}

const limitWarnings = (events: Parameters<typeof warningsIn>[0]) =>
  warningsIn(events).filter((kind) => kind === "rate-limit");

describe("the rate-limit warning", () => {
  it("is logged once with bun-security installed and better-auth's limiter on", async () => {
    const { app, events } = await appWith({ enabled: true }, true);
    await twoSignIns(app);
    expect(limitWarnings(events)).toEqual(["rate-limit"]);
    const warning = events.find(
      (event) => event.fields.warning === "rate-limit",
    );
    expect(warning?.fields.other).toBe("bun-security");
    expect(warning?.message).toContain("rateLimit: { enabled: false }");
  });

  it("negative control: not with better-auth's limiter off", async () => {
    const { app, events } = await appWith({ enabled: false }, true);
    await twoSignIns(app);
    expect(limitWarnings(events)).toEqual([]);
  });

  it("negative control: not without bun-security", async () => {
    const { app, events } = await appWith({ enabled: true }, false);
    await twoSignIns(app);
    expect(limitWarnings(events)).toEqual([]);
  });

  it("is logged for a bun-common throttle() ahead of the mount", async () => {
    const { logger, events } = createTestLogger();
    const app = new BunHttpAdapter(0, { logger });
    app.use(throttle({ limit: 100, window: "1m" }));
    mountAuth(app, makePlainAuth({ rateLimit: ON }));
    await twoSignIns(app);
    expect(limitWarnings(events)).toEqual(["rate-limit"]);
    expect(
      events.find((event) => event.fields.warning === "rate-limit")?.fields
        .other,
    ).toBe("a bun-common throttle()");
  });

  it("is not logged with warn: false, and the app's setting is left as it was", async () => {
    const { logger, events } = createTestLogger();
    const app = new BunHttpAdapter(0, { logger });
    app.use(throttle({ limit: 100, window: "1m" }));
    const auth = makePlainAuth({ rateLimit: ON });
    mountAuth(app, auth, { warn: false });
    await twoSignIns(app);
    expect(events).toEqual([]);
    expect((await auth.$context).rateLimit.enabled).toBe(true);
    expect(auth.options.rateLimit).toEqual(ON);
  });
});

/** Every preset that would count a request, off. */
const NO_PRESETS = {
  "per-ip": false,
  "per-user": false,
  not_found_per_minute: false,
  "login.account": false,
  "login.ip": false,
  "login.ip-failures": false,
  "login.ip-failures-ban": false,
  "login.failure-rate": false,
} as const satisfies SecurityPolicy["presets"];

describe("what counts as bun-security's limit", () => {
  /** The warnings of two sign-ins under `policy`, better-auth's limiter on, its routes marked or not. */
  async function warningsUnder(policy: SecurityPolicy, marked = false) {
    const { logger, events } = createTestLogger();
    const app = new BunHttpAdapter(0, { logger });
    const auth = makePlainAuth({ rateLimit: ON });
    const signIn = authSignInProfiles(auth);
    await installSecurity(
      app,
      createSecurity<BunRequest>({
        policy,
        secret: "a-test-secret-of-at-least-thirty-two-bytes",
        logger: () => {},
        identify: marked ? signIn.identify : undefined,
      }),
      { logger: () => {} },
    );
    if (marked) app.use(signIn.router);
    mountAuth(app, auth);
    await twoSignIns(app);
    return limitWarnings(events);
  }

  it("nothing, with its presets off and only lists in use (#974)", async () => {
    expect(
      await warningsUnder({
        presets: NO_PRESETS,
        lists: [{ ip: "203.0.113.9", action: "block" }],
      }),
    ).toEqual([]);
  });

  it("not a limit of other routes, nor one on better-auth's", async () => {
    const limits = (path: string) => ({
      presets: NO_PRESETS,
      limits: [{ id: "own", limit: 100, window: "1m", routes: [path] }],
    });
    expect(await warningsUnder(limits("POST /orders"))).toEqual([]);
    expect(await warningsUnder(limits("POST /api/auth/*"))).toEqual([
      "rate-limit",
    ]);
  });

  it("a preset, and a counted rule of the request", async () => {
    expect(
      await warningsUnder({ presets: { ...NO_PRESETS, "per-ip": true } }),
    ).toEqual(["rate-limit"]);
    expect(
      await warningsUnder({
        presets: NO_PRESETS,
        countedRules: [
          {
            id: "flood",
            event: "request",
            threshold: 1000,
            window: "1m",
            duration: "1h",
          },
        ],
      }),
    ).toEqual(["rate-limit"]);
  });

  it("the sign-in profiles: a profile's preset, and the login defences alone", async () => {
    expect(
      await warningsUnder(
        {
          presets: { ...NO_PRESETS, "login.ip": true },
          profiles: { login: { mode: "off" } },
        },
        true,
      ),
    ).toEqual(["rate-limit"]);
    expect(await warningsUnder({ presets: NO_PRESETS }, true)).toEqual([
      "rate-limit",
    ]);
    // The control: marked, with neither a limit nor the login defences.
    expect(
      await warningsUnder(
        { presets: NO_PRESETS, profiles: { login: { mode: "off" } } },
        true,
      ),
    ).toEqual([]);
  });
});

describe("the rate-limit warning on a plain Bun.serve (#986)", () => {
  /** Servers to stop after the file. */
  const servers: Bun.Server<undefined>[] = [];
  afterAll(async () => {
    await Promise.all(servers.map((server) => server.stop(true)));
  });

  /**
   * The rate-limit warnings of two sign-ins through
   * `withSecurity(security, withAuth(auth, app))` on a real `Bun.serve`.
   */
  async function warningsServed(
    rateLimit: { enabled: boolean },
    presets: SecurityPolicy["presets"],
  ) {
    const { logger, events } = createTestLogger();
    const auth = makePlainAuth({ rateLimit: { ...ON, ...rateLimit } });
    const security = createSecurity<Request>({
      // The client is loopback, which the internal list would exempt.
      policy: { internal: false, presets },
      secret: "a-test-secret-of-at-least-thirty-two-bytes",
      logger: () => {},
    });
    const server = Bun.serve({
      port: 0,
      fetch: withSecurity(
        security,
        withAuth(auth, () => new Response("app"), { logger }),
        { logger: () => {} },
      ),
    });
    servers.push(server);
    for (let i = 0; i < 2; i++) {
      const answer = await fetch(
        `http://127.0.0.1:${server.port}/api/auth/sign-in/email`,
        jsonPost(
          { email: "nobody@example.test", password: PASSWORD },
          { origin: ORIGIN },
        ),
      );
      expect(answer.status).toBe(401);
    }
    return { warnings: limitWarnings(events), events };
  }

  it("is logged once when a limit of bun-security counted the sign-in", async () => {
    const { warnings, events } = await warningsServed(
      { enabled: true },
      { ...NO_PRESETS, "per-ip": true },
    );
    expect(warnings).toEqual(["rate-limit"]);
    expect(
      events.find((event) => event.fields.warning === "rate-limit")?.fields
        .other,
    ).toBe("bun-security");
  });

  it("negative control: not with better-auth's limiter off", async () => {
    const { warnings } = await warningsServed(
      { enabled: false },
      { ...NO_PRESETS, "per-ip": true },
    );
    expect(warnings).toEqual([]);
  });

  it("negative control: not when bun-security only checked the sign-in", async () => {
    const { warnings } = await warningsServed({ enabled: true }, NO_PRESETS);
    expect(warnings).toEqual([]);
  });
});

describe("createLimiterCheck", () => {
  it("takes bun-security's word that it did not count, and warns when an older one does not say", async () => {
    const answer = (seen: { counted?: boolean } | undefined) =>
      createLimiterCheck(
        makePlainAuth({ rateLimit: ON }),
        () => () => seen,
      ).check(new Request(`${ORIGIN}/x`));
    expect(await answer(undefined)).toBeUndefined();
    expect(await answer({ counted: false })).toBeUndefined();
    expect(await answer({ counted: true })).toBe("bun-security");
    // @kingsleyweb/bun-security 3.4.0 has no `counted`.
    expect(await answer({})).toBe("bun-security");
  });

  it("finds bun-security's requestSecurity where the default loader looks", () => {
    expect(typeof loadRequestSecurity()).toBe("function");
  });

  it("loads bun-security only when better-auth's limiter is on, and once", async () => {
    let loads = 0;
    const load = () => {
      loads += 1;
      return () => undefined;
    };
    const off = createLimiterCheck(makePlainAuth(), load);
    expect(await off.check(new Request(`${ORIGIN}/x`))).toBeUndefined();
    expect(loads).toBe(0);
    const on = createLimiterCheck(makePlainAuth({ rateLimit: ON }), load);
    await on.check(new Request(`${ORIGIN}/x`));
    await on.check(new Request(`${ORIGIN}/y`));
    expect(loads).toBe(1);
  });

  it("answers nothing when bun-security is not installed", async () => {
    const check = createLimiterCheck(
      makePlainAuth({ rateLimit: ON }),
      () => undefined,
    );
    expect(await check.check(new Request(`${ORIGIN}/x`))).toBeUndefined();
  });
});
