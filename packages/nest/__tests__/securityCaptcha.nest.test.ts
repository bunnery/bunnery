/**
 * The CAPTCHA check on a Nest application: `SecurityGuard` runs it once the
 * route stage admitted a request, for the policy's CAPTCHA rules, a
 * `captcha` decision and the route's `@RequireCaptcha()`, with the token
 * from the header or the body Nest's adapter parsed before the guards. A
 * refusal is sent before the exception layer, so an app's filter cannot
 * reshape its `code`, and is thrown as a `SecurityCaptchaException`.
 */
import type { BunRequest, BunResponse } from "@bunnery/common";
import type {
  ArgumentsHost,
  ExceptionFilter,
  INestApplication,
} from "@nestjs/common";
import type { SecurityModuleOptions } from "../lib/security/index";
import {
  captchaProviders,
  recaptcha,
  turnstile,
} from "@bunnery/security/challenge";
import { requestSecurity } from "@bunnery/security/http";
import { fakeCaptchaVerifier } from "@bunnery/security/testing";
import { Catch, Controller, Module, Post, Req } from "@nestjs/common";
import { APP_FILTER, NestFactory } from "@nestjs/core";
import { afterAll, afterEach, describe, expect, it } from "bun:test";
import { BunHttpAdapter } from "../lib/BunHttpAdapter";
import {
  RequireCaptcha,
  SecurityCaptchaException,
  SecurityModule,
} from "../lib/security/index";
import "reflect-metadata";

const fake = await fakeCaptchaVerifier({
  hostname: "localhost",
  fallback: "pass",
  action: "login",
  score: 0.9,
  tokens: { bad: "fail", low: { score: 0.2 } },
});
afterAll(() => fake.close());

/** Applications to close after each test. */
const apps: INestApplication[] = [];

afterEach(async () => {
  for (const app of apps.splice(0).reverse()) await app.close();
});

/** What the handlers saw: the CAPTCHA outcome @bunnery/security recorded. */
const seen: (string | undefined)[] = [];

@Controller()
class AppController {
  @Post("signup")
  signup(@Req() req: BunRequest) {
    seen.push(requestSecurity(req)?.captcha?.outcome);
    return { ok: true };
  }

  @Post("open")
  open() {
    return { ok: true };
  }

  @Post("contact")
  @RequireCaptcha()
  contact() {
    return { ok: true };
  }

  @Post("login")
  @RequireCaptcha({ provider: "recaptcha", action: "login", minScore: 0.5 })
  login() {
    return { ok: true };
  }

  @Post("misnamed")
  @RequireCaptcha({ provider: "hcaptcha" })
  misnamed() {
    return { ok: true };
  }
}

@Controller("guarded")
@RequireCaptcha({ provider: "recaptcha" })
class GuardedController {
  @Post("default")
  byController() {
    return { ok: true };
  }

  @Post("own")
  @RequireCaptcha({ provider: "turnstile" })
  byHandler() {
    return { ok: true };
  }
}

/** An app filter that rewrites every exception's body. */
@Catch()
class RewritingFilter implements ExceptionFilter {
  static caught: unknown[] = [];

  catch(exception: unknown, host: ArgumentsHost): void {
    RewritingFilter.caught.push(exception);
    const res = host.switchToHttp().getResponse<BunResponse>();
    if (exception instanceof SecurityCaptchaException && exception.sent) {
      return;
    }
    void res.status(418).json({ rewritten: true });
  }
}

/** The providers: Turnstile first, then reCAPTCHA v3. */
const providers = () =>
  captchaProviders({
    turnstile: turnstile({
      siteKey: "ts",
      secret: "s",
      verifyUrl: fake.url("turnstile"),
    }),
    recaptcha: recaptcha({
      version: 3,
      siteKey: "rc",
      secret: "s",
      verifyUrl: fake.url("recaptcha"),
    }),
  });

/** Boots the controllers under `SecurityModule.forRoot(options)`. */
async function boot(
  options: Partial<SecurityModuleOptions>,
  extra: unknown[] = [],
): Promise<BunHttpAdapter> {
  class AppModule {}
  Module({
    imports: [
      SecurityModule.forRoot({
        policy: {
          captcha: {
            rules: [
              {
                id: "signup",
                when: { path: { equals: "/signup" } },
                provider: "turnstile",
              },
            ],
          },
        },
        logger: () => {},
        captcha: providers(),
        ...options,
      }),
    ],
    controllers: [AppController, GuardedController],
    providers: extra as never[],
  })(AppModule);
  const adapter = new BunHttpAdapter();
  const app = await NestFactory.create(AppModule, adapter, {
    logger: false,
    abortOnError: false,
  });
  apps.push(app);
  await app.init();
  return adapter;
}

let n = 0;
const fresh = () => `token-${++n}-${crypto.randomUUID()}`;

/** A POST to `path`. */
const post = (
  adapter: BunHttpAdapter,
  path: string,
  init: { headers?: Record<string, string>; body?: string } = {},
) =>
  adapter.fetch(path, {
    method: "POST",
    remoteAddress: "203.0.113.10",
    ...init,
  });

/** The answer's code and the providers it offers. */
async function problem(response: Response) {
  const body = (await response.json()) as {
    code?: string;
    captcha?: { providers: { provider: string }[] };
  };
  return {
    status: response.status,
    code: body.code,
    providers: body.captcha?.providers.map((p) => p.provider) ?? [],
  };
}

describe("SecurityGuard and the CAPTCHA check", () => {
  it("asks a policy rule's route for a token and admits a good one", async () => {
    const adapter = await boot({});
    expect(await problem(await post(adapter, "/signup"))).toEqual({
      status: 403,
      code: "captcha_required",
      providers: ["turnstile"],
    });
    seen.length = 0;
    const ok = await post(adapter, "/signup", {
      headers: { "x-captcha-response": fresh() },
    });
    expect(ok.status).toBe(201);
    expect(seen).toEqual(["passed"]);
    expect((await post(adapter, "/open")).status).toBe(201);
  });

  it("reads the token from the body Nest's adapter parsed: a form's field, a JSON captchaToken", async () => {
    const adapter = await boot({});
    const form = await post(adapter, "/signup", {
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: `email=ada%40example.com&cf-turnstile-response=${fresh()}`,
    });
    expect(form.status).toBe(201);
    const json = await post(adapter, "/signup", {
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "ada@example.com", captchaToken: fresh() }),
    });
    expect(json.status).toBe(201);
    const bad = await post(adapter, "/signup", {
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ captchaToken: "bad" }),
    });
    expect((await problem(bad)).code).toBe("captcha_failed");
  });

  it("@RequireCaptcha() asks on its route with no policy rule; the route without it is not asked", async () => {
    const adapter = await boot({ policy: {} });
    expect(await problem(await post(adapter, "/contact"))).toEqual({
      status: 403,
      code: "captcha_required",
      providers: ["turnstile"],
    });
    expect(
      (
        await post(adapter, "/contact", {
          headers: { "x-captcha-response": fresh() },
        })
      ).status,
    ).toBe(201);
    // Negative control: the same policy, a route without the decorator.
    expect((await post(adapter, "/signup")).status).toBe(201);
  });

  it("@RequireCaptcha({ provider, action, minScore }) checks the action and the score", async () => {
    const adapter = await boot({ policy: {} });
    expect((await problem(await post(adapter, "/login"))).providers).toEqual([
      "recaptcha",
    ]);
    expect(
      (
        await post(adapter, "/login", {
          headers: { "x-captcha-response": fresh() },
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await problem(
          await post(adapter, "/login", {
            headers: { "x-captcha-response": "low" },
          }),
        )
      ).code,
    ).toBe("captcha_failed");
  });

  it("the handler's @RequireCaptcha() wins over the controller's", async () => {
    const adapter = await boot({ policy: {} });
    expect(
      (await problem(await post(adapter, "/guarded/default"))).providers,
    ).toEqual(["recaptcha"]);
    expect(
      (await problem(await post(adapter, "/guarded/own"))).providers,
    ).toEqual(["turnstile"]);
  });

  it("a list entry's captcha action is enforced on Nest", async () => {
    const adapter = await boot({
      policy: { lists: [{ ip: "203.0.113.0/24", action: "captcha" }] },
    });
    expect(await problem(await post(adapter, "/open"))).toEqual({
      status: 403,
      code: "captcha_required",
      providers: ["turnstile"],
    });
    expect(
      (
        await post(adapter, "/open", {
          headers: { "x-captcha-response": fresh() },
        })
      ).status,
    ).toBe(201);
  });

  it("an app's catch-all filter cannot reshape the refusal: it is sent before, as a SecurityCaptchaException", async () => {
    RewritingFilter.caught = [];
    const adapter = await boot({}, [
      { provide: APP_FILTER, useClass: RewritingFilter },
    ]);
    const refused = await post(adapter, "/signup");
    expect(await problem(refused)).toEqual({
      status: 403,
      code: "captcha_required",
      providers: ["turnstile"],
    });
    expect(refused.headers.get("content-type")).toStartWith(
      "application/problem+json",
    );
    expect(refused.headers.get("cache-control")).toBe("no-store");
    // The answer is out before the exception reaches the filters.
    for (let i = 0; i < 50 && RewritingFilter.caught.length === 0; i++) {
      await Bun.sleep(2);
    }
    const caught = RewritingFilter.caught[0] as SecurityCaptchaException;
    expect(caught).toBeInstanceOf(SecurityCaptchaException);
    expect(caught.sent).toBe(true);
    expect(caught.check.outcome).toBe("required");
    expect(caught.check.rule).toBe("signup");
    expect(caught.getStatus()).toBe(403);
    // Negative control: the filter does rewrite an ordinary exception.
    expect((await post(adapter, "/misnamed")).status).toBe(418);
  });

  it("a provider that is not registered is a ConfigError, never a pass", async () => {
    const adapter = await boot({ policy: {} });
    const answer = await post(adapter, "/misnamed", {
      headers: { "x-captcha-response": fresh() },
    });
    expect(answer.status).toBe(500);
  });

  it("without providers, a route that requires a CAPTCHA fails rather than passing", async () => {
    const adapter = await boot({ policy: {}, captcha: undefined });
    expect((await post(adapter, "/contact")).status).toBe(500);
    expect((await post(adapter, "/open")).status).toBe(201);
  });
});
