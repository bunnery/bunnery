/**
 * `authUi()`: its options and each refusal's message, the base-path rule
 * beside better-auth's, the shell with the description inlined, its headers
 * (CSP with an absolute `authBase`, `Referrer-Policy`, `no-store`),
 * `config.json`, the history fallback, better-auth's routes under the
 * pages' base left alone, `links` and `unauthorized`.
 */
import { createTestLogger, noopLogger } from "@bunnery/common";
import { mountAuth } from "@bunnery/auth";
import { authFields } from "@bunnery/auth/fields";
import { createI18n } from "@bunnery/i18n";
import { describe, expect, it } from "bun:test";
import { authUi } from "../../../lib/auth";
import { authUiConfigOf } from "../../../lib/auth/authUi";
import {
  cspNonce,
  fixtureAuthUi,
  hosted,
  makeAuth,
  parseCsp,
  shellConfig,
} from "./helpers";

describe("authUi() options", () => {
  const refusals: Array<[Record<string, unknown>, string]> = [
    [
      { auth: {} },
      "authUi(): auth must be the app's betterAuth({...}) instance",
    ],
    [
      { basePath: "auth" },
      'authUi(): basePath must be an absolute path starting with "/"',
    ],
    [
      { basePath: "/api/auth" },
      "authUi(): basePath /api/auth is better-auth's base path /api/auth or under it, where mountAuth answers every request. Mount the pages beside it, e.g. at /auth with better-auth at /api/auth",
    ],
    [
      { basePath: "/api/auth/pages" },
      "authUi(): basePath /api/auth/pages is better-auth's base path /api/auth or under it",
    ],
    [
      { authBase: "ftp://id.example.com" },
      "authUi(): authBase must use http: or https:",
    ],
    [
      { authBase: "https://user:pw@id.example.com/api/auth" },
      "authUi(): authBase may not carry a user name or password",
    ],
    [
      { afterSignIn: "https://evil.example" },
      'authUi(): afterSignIn must be a path on this origin starting with one "/", with no spaces or backslashes',
    ],
    [
      { afterSignIn: "//evil.example" },
      "authUi(): afterSignIn must be a path on this origin",
    ],
    [
      { afterSignOut: "/\\evil" },
      "authUi(): afterSignOut must be a path on this origin",
    ],
    [
      { returnParam: "return to" },
      'authUi(): returnParam must be letters, digits, "_", ".", "~" and "-"',
    ],
    [
      { returnOrigins: ["https://admin.example.com/app"] },
      "authUi(): returnOrigins must hold origins with no path, like https://admin.example.com",
    ],
    [
      { returnOrigins: "https://admin.example.com" },
      "authUi(): returnOrigins must be an array of http(s) origins",
    ],
    [
      { pages: { organizations: false } },
      "authUi(): pages.organizations is not a page that can be hidden: use signUp, forgotPassword",
    ],
    [{ pages: { signUp: "no" } }, "authUi(): pages.signUp must be a boolean"],
    [
      { twoFactor: true },
      "authUi(): twoFactor must be an object: { trustDevice? }",
    ],
    [
      { twoFactor: { rememberFor: 30 } },
      'authUi(): twoFactor: unknown key "rememberFor" (known: trustDevice)',
    ],
    [
      { twoFactor: { trustDevice: "yes" } },
      "authUi(): twoFactor.trustDevice must be a boolean",
    ],
    [
      { fields: { company: { minLength: 3 } } },
      "authUi(): fields.company.minLength is not an option: use label, placeholder, help, order or hidden. A field's rules are the server's own",
    ],
    [
      { fields: { company: { order: "first" } } },
      "authUi(): fields.company.order must be a finite number",
    ],
    [
      { fields: { company: { label: "" } } },
      "authUi(): fields.company.label must be a non-empty string",
    ],
    [{ frame: "split" }, 'authUi(): frame must be "card"'],
    [
      { brand: { logo: "/logo.svg" } },
      "authUi(): brand.name must be a non-empty string",
    ],
    [
      { brand: { name: "Example", logo: "https://cdn.example.com/logo.svg" } },
      "authUi(): brand.logo must be a path on this origin or a data:image/svg+xml URL",
    ],
    [
      { brand: { name: "Example", tagline: "Hi" } },
      "authUi(): brand.tagline is not an option: use name, logo, logoDark or homeUrl",
    ],
    [
      { brand: { name: "Example", homeUrl: "javascript:alert(1)" } },
      "authUi(): brand.homeUrl must use http: or https:",
    ],
    [
      { authorize: () => true },
      "authUi(): authorize is not an option: these pages are for people not signed in yet. Put a host's own check in middleware",
    ],
    [{ title: "" }, "authUi(): title must be a non-empty string"],
  ];
  for (const [options, message] of refusals) {
    it(`refuses ${JSON.stringify(options).slice(0, 70)}`, () => {
      expect(() => fixtureAuthUi(options as never)).toThrow(message);
    });
  }

  it("refuses a base path under an instance's own basePath or baseURL path", () => {
    expect(() =>
      fixtureAuthUi({
        auth: makeAuth({ basePath: "/identity" }),
        basePath: "/identity",
      }),
    ).toThrow("is better-auth's base path /identity");
    expect(() =>
      fixtureAuthUi({
        auth: makeAuth({ baseURL: "http://localhost/sso" }),
        basePath: "/sso/pages",
      }),
    ).toThrow("is better-auth's base path /sso");
  });

  it("allows better-auth under the pages (/auth and /auth/api), and an auth server on another origin", () => {
    expect(
      fixtureAuthUi({ auth: makeAuth({ basePath: "/auth/api" }) }).basePath,
    ).toBe("/auth");
    expect(
      fixtureAuthUi({
        basePath: "/api/auth",
        authBase: "https://id.example.com/api/auth",
      }).basePath,
    ).toBe("/api/auth");
  });

  it("links and unauthorized point at the pages; authUi() is createAuthUi over the package's bundle", () => {
    const ui = fixtureAuthUi({ basePath: "/account/", returnParam: "next" });
    expect(ui.basePath).toBe("/account");
    expect(ui.links.signIn("/billing?x=1")).toBe(
      "/account/sign-in?next=%2Fbilling%3Fx%3D1",
    );
    expect(ui.links.error).toBe("/account/error");
    expect(ui.unauthorized).toEqual({
      redirectTo: "/account/sign-in",
      returnParam: "next",
    });
    expect(Object.isFrozen(ui)).toBe(true);
    expect(typeof authUi).toBe("function");
  });
});

describe("authUi() serving", () => {
  it("serves the shell for every page with the description inlined, under the strict headers", async () => {
    const ui = fixtureAuthUi({
      brand: { name: "Example", logo: "/logo.svg" },
      fields: { company: { placeholder: "Example Org" } },
      returnOrigins: ["https://admin.example.com"],
    });
    for (const path of ["/", "/sign-in", "/sign-up", "/reset-password"]) {
      const response = await hosted(ui).fetch(
        `/auth${path === "/" ? "" : path}`,
      );
      expect(response.status, path).toBe(200);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(response.headers.get("referrer-policy")).toBe("no-referrer");
      const csp = parseCsp(response.headers.get("content-security-policy"));
      expect(csp.get("frame-ancestors")).toEqual(["'none'"]);
      expect(csp.get("connect-src")).toEqual(["'self'"]);
      expect(csp.has("frame-src")).toBe(false);
      const html = await response.text();
      const config = shellConfig(html);
      expect(config).toMatchObject({
        version: 1,
        title: "Sign in",
        basePath: "/auth",
        assetsPath: "/auth/assets",
        afterSignIn: "/",
        afterSignOut: null,
        returnParam: "returnTo",
        returnOrigins: ["https://admin.example.com"],
        pages: { signUp: true, forgotPassword: true },
        frame: "card",
        brand: {
          name: "Example",
          logo: "/logo.svg",
          logoDark: null,
          homeUrl: null,
        },
        description: {
          version: 1,
          authBase: "/api/auth",
          signUp: { enabled: true, verifyEmail: true },
          password: { minLength: 8, maxLength: 128, reset: true },
        },
      });
      expect(html).toContain("<title>Sign in · Example</title>");
      expect(
        cspNonce(response.headers.get("content-security-policy")),
      ).toBeTruthy();
    }
  });

  it("serves the same configuration at config.json, no-store, HEAD with a length", async () => {
    const ui = fixtureAuthUi();
    const response = await hosted(ui).fetch("/auth/config.json");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toStartWith(
      "application/json",
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toEqual(
      JSON.parse(JSON.stringify(await authUiConfigOf(ui))) as Record<
        string,
        unknown
      >,
    );
    const head = await hosted(ui).fetch("/auth/config.json", {
      method: "HEAD",
    });
    expect(head.status).toBe(200);
    expect(Number(head.headers.get("content-length"))).toBe(
      JSON.stringify(body).length,
    );
    expect(await head.text()).toBe("");
  });

  it("adds an absolute authBase's origin to connect-src, and carries it in the description", async () => {
    const ui = fixtureAuthUi({ authBase: "https://id.example.com/api/auth/" });
    const response = await hosted(ui).fetch("/auth/sign-in");
    const csp = parseCsp(response.headers.get("content-security-policy"));
    expect(csp.get("connect-src")).toEqual([
      "'self'",
      "https://id.example.com",
    ]);
    expect(shellConfig(await response.text())).toMatchObject({
      description: { authBase: "https://id.example.com/api/auth" },
    });
  });

  it("carries twoFactor.trustDevice in the configuration, off by default", async () => {
    const plain = await hosted(fixtureAuthUi()).fetch("/auth/two-factor");
    expect(shellConfig(await plain.text())).toMatchObject({
      twoFactor: { trustDevice: false },
    });
    const trusting = await hosted(
      fixtureAuthUi({ twoFactor: { trustDevice: true } }),
    ).fetch("/auth/two-factor");
    expect(shellConfig(await trusting.text())).toMatchObject({
      twoFactor: { trustDevice: true },
    });
  });

  it("leaves better-auth's routes under the pages' base to mountAuth", async () => {
    const auth = makeAuth({ basePath: "/auth/api" });
    const ui = fixtureAuthUi({ auth });
    const app = hosted(ui);
    mountAuth(app, auth, { warn: false });
    const session = await app.fetch("/auth/api/get-session");
    expect(session.status).toBe(200);
    expect(await session.json()).toBeNull();
    const page = await app.fetch("/auth/sign-in");
    expect(page.headers.get("content-type")).toStartWith("text/html");
  });

  it("answers no write: a POST to a page is not the pages'", async () => {
    const ui = fixtureAuthUi();
    const response = await hosted(ui).fetch("/auth/sign-in", {
      method: "POST",
    });
    expect(response.status).toBe(404);
  });

  it("warns about a fields entry that names no field of the instance", async () => {
    const { logger, events } = createTestLogger();
    const ui = fixtureAuthUi({
      logger,
      fields: { compnay: { label: "Company" } },
    });
    await authUiConfigOf(ui);
    expect(
      events.some((event) =>
        event.message.startsWith(
          "authUi(): fields.compnay names no field of the instance",
        ),
      ),
    ).toBe(true);
  });

  it("answers 500 and logs when the instance cannot be described, and tries again", async () => {
    const auth = makeAuth();
    let fail = true;
    const real = auth.$context;
    Object.defineProperty(auth, "$context", {
      get: () => (fail ? Promise.reject(new Error("boom")) : real),
    });
    const { logger, events } = createTestLogger();
    const ui = fixtureAuthUi({ auth, logger });
    const failed = await hosted(ui).fetch("/auth/config.json");
    expect(failed.status).toBe(500);
    expect(
      events.some(
        (event) =>
          event.message ===
          "auth ui could not describe the better-auth instance",
      ),
    ).toBe(true);
    fail = false;
    expect((await hosted(ui).fetch("/auth/config.json")).status).toBe(200);
  });

  it("authUi() itself builds the package's own bundle source", () => {
    const ui = authUi({ auth: makeAuth(), logger: noopLogger, dev: true });
    expect(ui.basePath).toBe("/auth");
  });
});

describe("authUi()'s languages", () => {
  it("answers in Accept-Language's choice among the offered, with the host's messages", async () => {
    const ui = fixtureAuthUi({
      messages: { fr: { "auth.frame.loading": "Chargement…" } },
    });
    const response = await ui.router.fetch("/sign-in", {
      headers: { "accept-language": "fr-CH, fr;q=0.9, en;q=0.8" },
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("vary")).toBe("Accept-Language");
    const html = await response.text();
    expect(html).toContain('<html lang="fr" dir="ltr">');
    const config = shellConfig(html) as {
      i18n: { locale: string; messages: Record<string, unknown> };
    };
    expect(config.i18n.locale).toBe("fr");
    expect(JSON.stringify(config.i18n.messages)).toContain("Chargement…");
  });

  it("refuses a message under a key the pages do not have", () => {
    expect(() =>
      fixtureAuthUi({
        // A key the pages do not have: refused at run time as well.
        messages: { fr: { "auth.frame.nothing": "Rien" } } as never,
      }),
    ).toThrow(/auth\.frame\.nothing/);
  });

  /** An instance whose fields name translation keys. */
  const keyedAuth = (
    company: Record<string, { key: string; message?: string }> = {
      maxLength: { key: "app.fields.companyTooLong" },
    },
  ) => {
    const declared = authFields({
      company: {
        type: "text",
        placeholder: "Example Org",
        maxLength: 80,
        messages: company,
      },
      team: {
        type: "text",
        placeholder: "Core",
        maxLength: 80,
        messages: { maxLength: { key: "app.fields.teamTooLong" } },
      },
    });
    return makeAuth({
      user: { additionalFields: declared.additionalFields },
      plugins: [declared.plugin()],
    });
  };

  it("takes messages for the keys the app's fields name, with the rule's values as arguments", async () => {
    const ui = fixtureAuthUi({
      auth: keyedAuth(),
      messages: {
        fr: { "app.fields.companyTooLong": "{limit} caractères au plus." },
      },
    });
    const response = await ui.router.fetch("/sign-up", {
      headers: { "accept-language": "fr" },
    });
    const config = shellConfig(await response.text()) as {
      i18n: { messages: Record<string, Record<string, string>> };
    };
    expect(config.i18n.messages.fr?.["app.fields.companyTooLong"]).toBe(
      "{limit} caractères au plus.",
    );
  });

  it("gives an app's i18n the English of the fields' keys, and passes its text for them to the page", async () => {
    const i18n = createI18n({
      locales: ["en", "fr"],
      messages: {
        fr: {
          "app.fields.teamTooLong": "{limit} caractères au plus.",
          "app.other": "Not the pages'",
        },
      },
    });
    const ui = fixtureAuthUi({ auth: keyedAuth(), i18n });
    const response = await ui.router.fetch("/sign-up", {
      headers: { "accept-language": "fr" },
    });
    const config = shellConfig(await response.text()) as {
      i18n: { messages: Record<string, Record<string, string>> };
    };
    expect(config.i18n.messages.fr?.["app.fields.teamTooLong"]).toBe(
      "{limit} caractères au plus.",
    );
    // Negative control: a key neither the pages nor the fields name stays out.
    expect(JSON.stringify(config.i18n.messages)).not.toContain("app.other");
  });

  it("refuses a key no field names, a field key the pages use, and one key worded two ways", () => {
    expect(() =>
      fixtureAuthUi({
        auth: keyedAuth(),
        messages: { fr: { "app.fields.nothing": "Rien" } },
      }),
    ).toThrow(/\["app\.fields\.nothing"\]: there is no message with this key/);
    // Negative control: the same message, given without the field that names it.
    expect(() =>
      fixtureAuthUi({
        messages: { fr: { "app.fields.companyTooLong": "{limit} au plus." } },
      }),
    ).toThrow(
      /\["app\.fields\.companyTooLong"\]: there is no message with this key/,
    );
    expect(() =>
      fixtureAuthUi({
        auth: keyedAuth({ maxLength: { key: "auth.frame.loading" } }),
      }),
    ).toThrow(
      "authUi(): the field \"company\" names the key auth.frame.loading for messages.maxLength, which is one of the pages' own keys; choose a key of the app's namespace",
    );
    expect(() =>
      fixtureAuthUi({
        auth: keyedAuth({
          maxLength: { key: "app.fields.teamTooLong", message: "Too long." },
        }),
      }),
    ).toThrow(
      'authUi(): the key app.fields.teamTooLong words two messages ("Too long." and "Use {limit} characters or fewer."); give each its own key',
    );
  });

  it("refuses a translation that names a value its English does not", () => {
    expect(() =>
      fixtureAuthUi({
        auth: keyedAuth(),
        messages: { fr: { "app.fields.companyTooLong": "{max} au plus." } },
      }),
    ).toThrow(
      /\{max\} is not an argument of this message \(it takes \{limit\}\)/,
    );
  });

  it("offers the pseudo-locales with dev: true", async () => {
    const ui = fixtureAuthUi({ dev: true });
    const response = await ui.router.fetch("/", {
      headers: { "accept-language": "en-XA" },
    });
    const config = shellConfig(await response.text()) as {
      i18n: { locale: string };
    };
    expect(config.i18n.locale).toBe("en-XA");
  });
});
