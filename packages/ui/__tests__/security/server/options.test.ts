/**
 * `securityUi()` option validation and the configuration it resolves: every
 * unusable option is @bunnery/common's `ConfigError` at call time.
 */
import { ConfigError, createTestLogger } from "@bunnery/common";
import { afterAll, describe, expect, it } from "bun:test";
import { securityUi } from "../../../lib/security/index";
import type { SecurityUiSectionId } from "../../../lib/security/browser/sections";
import { SECURITY_SECTIONS } from "../../../lib/security/browser/sections";
import {
  closeSecurityApis,
  fixtureSecurityUi,
  memorySecurityApi,
} from "./helpers";

afterAll(closeSecurityApis);

/** Expects `fn` to throw a `ConfigError` matching `pattern`. */
function expectConfigError(fn: () => unknown, pattern: RegExp | string): void {
  let caught: unknown;
  try {
    fn();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(ConfigError);
  expect((caught as Error).message).toMatch(pattern);
}

describe("api and apiUrl", () => {
  it("takes exactly one", async () => {
    const api = await memorySecurityApi();
    expectConfigError(() => securityUi({} as never), /needs api .* or apiUrl/);
    expectConfigError(
      () => securityUi({ api, apiUrl: "/x" } as never),
      /api or apiUrl, not both/,
    );
    expectConfigError(
      () => securityUi({ api: {} as never }),
      /result of createSecurityApi/,
    );
    expectConfigError(() => securityUi(null as never), /securityUi\(\)/);
  });

  it("with api, the API's base, docs and live come from it", async () => {
    const api = await memorySecurityApi();
    const ui = fixtureSecurityUi({ api });
    expect(ui.config.apiBase).toBe("/security/api");
    expect(ui.config.docs).toEqual({
      openapi: "/security/api/openapi.json",
      asyncapi: "/security/api/asyncapi.json",
    });
    expect(ui.config.live).toEqual({ path: "/security/api/live" });
  });

  it("with apiUrl, a path or an absolute URL", () => {
    expect(
      fixtureSecurityUi({ apiUrl: "/admin/sec-api/" }).config.apiBase,
    ).toBe("/admin/sec-api");
    expect(
      fixtureSecurityUi({ apiUrl: "https://sec.example.com/api" }).config
        .apiBase,
    ).toBe("https://sec.example.com/api");
    expectConfigError(
      () => fixtureSecurityUi({ apiUrl: "javascript:alert(1)" }),
      /apiUrl/,
    );
  });
});

describe("basePath", () => {
  it("defaults to /security and may not be or sit under the API's", async () => {
    const api = await memorySecurityApi({ basePath: "/admin/api" });
    expect(fixtureSecurityUi({ api }).basePath).toBe("/security");
    expectConfigError(
      () => fixtureSecurityUi({ api, basePath: "/admin/api" }),
      /may not equal or sit under/,
    );
    expectConfigError(
      () => fixtureSecurityUi({ api, basePath: "/admin/api/ui" }),
      /may not equal or sit under/,
    );
    expectConfigError(
      () => fixtureSecurityUi({ apiUrl: "/x", basePath: "/x/ui" }),
      /may not equal or sit under/,
    );
    // The API under the UI is allowed: the UI's router leaves its paths alone.
    expect(fixtureSecurityUi({ apiUrl: "/security/api" }).basePath).toBe(
      "/security",
    );
  });

  it("refuses odd paths", () => {
    expectConfigError(
      () => fixtureSecurityUi({ basePath: "security" }),
      /absolute path/,
    );
    expectConfigError(() => fixtureSecurityUi({ basePath: "/" }), /may not be/);
  });
});

describe("the config", () => {
  it("has the defaults", () => {
    const { config } = fixtureSecurityUi();
    expect(config).toEqual({
      version: 1,
      title: "Security",
      brand: null,
      basePath: "/security",
      assetsPath: "/security/assets",
      apiBase: "/security/api",
      csrfHeader: "x-bun-security-csrf",
      encryption: null,
      breakGlass: false,
      docs: {
        openapi: "/security/api/openapi.json",
        asyncapi: "/security/api/asyncapi.json",
      },
      live: { path: "/security/api/live" },
      theme: "system",
      layout: {
        align: "center",
        scope: "content",
        maxWidth: 1400,
        density: "compact",
      },
      i18n: {
        option: "auto",
        locale: "en",
        dir: "ltr",
        fallbackLocale: "en",
        locales: ["en"],
        messages: {},
        messagesPath: "/security/i18n",
        onDemand: null,
      },
      unauthorized: null,
      shell: "full",
      sections: Object.fromEntries(
        SECURITY_SECTIONS.map((section) => [section.id, true]),
      ) as Record<SecurityUiSectionId, boolean>,
      stepUp: null,
      idleText: {},
    });
    expect(Object.isFrozen(config)).toBe(true);
  });

  it("csrfHeader is a header name, lower-cased", () => {
    expect(
      fixtureSecurityUi({ csrfHeader: "X-My-Csrf" }).config.csrfHeader,
    ).toBe("x-my-csrf");
    expectConfigError(
      () => fixtureSecurityUi({ csrfHeader: "a b" }),
      /csrfHeader/,
    );
  });

  it("csrfHeader takes every UI's type, but false is refused: the security API always checks one", () => {
    expectConfigError(
      () => fixtureSecurityUi({ csrfHeader: false }),
      /^csrfHeader cannot be false: the security API checks a CSRF header on every change, so the UI always sends one$/,
    );
  });

  it("breakGlass follows the API's account, or the apiUrl option", async () => {
    expect(
      fixtureSecurityUi({ api: await memorySecurityApi() }).config.breakGlass,
    ).toBe(false);
    expect(
      fixtureSecurityUi({
        api: await memorySecurityApi({ withBreakGlass: true }),
      }).config.breakGlass,
    ).toBe(true);
    expect(
      fixtureSecurityUi({ apiUrl: "/a", breakGlass: true }).config.breakGlass,
    ).toBe(true);
    expect(fixtureSecurityUi({ apiUrl: "/a" }).config.breakGlass).toBe(false);
    expectConfigError(
      () => fixtureSecurityUi({ apiUrl: "/a", breakGlass: "yes" as never }),
      /breakGlass must be a boolean/,
    );
  });

  it("theme and layout are the kit's", () => {
    expect(fixtureSecurityUi({ theme: "dark" }).config.theme).toBe("dark");
    expect(
      fixtureSecurityUi({ layout: { align: "left", maxWidth: 1200 } }).config
        .layout,
    ).toEqual({
      align: "left",
      scope: "content",
      maxWidth: 1200,
      density: "compact",
    });
    expectConfigError(
      () => fixtureSecurityUi({ theme: "pink" as never }),
      /theme/,
    );
    expectConfigError(
      () => fixtureSecurityUi({ layout: { maxWidth: -1 } }),
      /maxWidth/,
    );
  });

  it("unauthorized is the kit's, and may not point inside the UI", () => {
    expect(
      fixtureSecurityUi({ unauthorized: { redirectTo: "/login" } }).config
        .unauthorized,
    ).toEqual({
      redirectTo: "/login",
      returnParam: "returnTo",
      statuses: [401],
    });
    expectConfigError(
      () =>
        fixtureSecurityUi({ unauthorized: { redirectTo: "/security/login" } }),
      /basePath/,
    );
  });

  it("idleText: the keys given, checked, in the config", () => {
    const idleText = {
      signedOut: "Signed out after {duration} idle. Sign in to {app} again.",
      coveredTitle: "{app}: covered",
      warningTitle: "Still with us?",
      lockTitle: "{app} is on hold",
    };
    expect(fixtureSecurityUi({ idleText }).config.idleText).toEqual(idleText);
    expect(
      fixtureSecurityUi({ idleText: { warningTitle: "Still with us?" } }).config
        .idleText,
    ).toEqual({ warningTitle: "Still with us?" });
    expectConfigError(
      () => fixtureSecurityUi({ idleText: "Still here?" as never }),
      /idleText must be an object/,
    );
    expectConfigError(
      () => fixtureSecurityUi({ idleText: { title: "x" } as never }),
      /idleText.title is not an option/,
    );
    expectConfigError(
      () => fixtureSecurityUi({ idleText: { lockTitle: "   " } }),
      /idleText.lockTitle must be a non-empty string/,
    );
    expectConfigError(
      () => fixtureSecurityUi({ idleText: { lockTitle: 7 as never } }),
      /idleText.lockTitle must be a non-empty string/,
    );
    expectConfigError(
      () => fixtureSecurityUi({ idleText: { warningTitle: "x".repeat(121) } }),
      /at most 120 characters/,
    );
    expect(
      fixtureSecurityUi({ idleText: { signedOut: "x".repeat(400) } }).config
        .idleText.signedOut,
    ).toHaveLength(400);
    expectConfigError(
      () => fixtureSecurityUi({ idleText: { signedOut: "x".repeat(401) } }),
      /at most 400 characters/,
    );
    // {duration} belongs to the signed-out sentence; a typo is refused.
    expectConfigError(
      () => fixtureSecurityUi({ idleText: { lockTitle: "Locked {duration}" } }),
      /unknown placeholder \{duration\}/,
    );
    expectConfigError(
      () => fixtureSecurityUi({ idleText: { lockTitle: "{App} is locked" } }),
      /unknown placeholder \{App\}/,
    );
  });

  it("messages take each idleText sentence word for word: every placeholder idleText takes for a key, kit.idle.signedOutNoActivity with {app}", () => {
    // What idleText takes for each key (its documented placeholders).
    const sentences: Record<string, string> = {
      "kit.idle.signedOut":
        "You were away {duration}, so {app} signed you out.",
      "kit.idle.signedOutNoActivity": "{app} signed you out.",
      "kit.idle.coveredTitle": "{app} is covered",
      "kit.idle.warningTitle": "{app}: still there?",
      "kit.idle.lockTitle": "{app} is paused",
    };
    for (const [key, sentence] of Object.entries(sentences)) {
      expect(
        fixtureSecurityUi({ messages: { en: { [key]: sentence } } }).config
          .idleText,
        key,
      ).toEqual({});
    }
  });

  it("negative control: a placeholder idleText refuses for a key is refused in messages too", () => {
    expectConfigError(
      () =>
        fixtureSecurityUi({
          messages: { en: { "kit.idle.warningTitle": "{duration} left?" } },
        }),
      'messages["en"]["kit.idle.warningTitle"]: {duration} is not an argument of this message (it takes {app})',
    );
    expectConfigError(
      () =>
        fixtureSecurityUi({
          messages: {
            en: { "kit.idle.signedOutNoActivity": "After {duration}." },
          },
        }),
      'messages["en"]["kit.idle.signedOutNoActivity"]: {duration} is not an argument of this message (it takes {app})',
    );
  });

  it("idleText: deprecated, with one warning naming the messages keys; refused beside the same key in messages", () => {
    const { logger, events } = createTestLogger();
    fixtureSecurityUi({
      logger,
      idleText: { warningTitle: "Still with us?", lockTitle: "{app} waits" },
    });
    expect(
      events.filter((event) => event.level === "warn").map((e) => e.message),
    ).toEqual([
      'idleText is deprecated and will be removed in 5.0: give the same sentences in messages, per language, under "kit.idle.warningTitle", "kit.idle.lockTitle"',
    ]);
    // The same sentence through messages is accepted, with no warning.
    const quiet = createTestLogger();
    expect(
      fixtureSecurityUi({
        logger: quiet.logger,
        messages: { fr: { "kit.idle.warningTitle": "Toujours là ?" } },
      }).config.idleText,
    ).toEqual({});
    expect(quiet.events.filter((event) => event.level === "warn")).toEqual([]);
    expectConfigError(
      () =>
        fixtureSecurityUi({
          idleText: { warningTitle: "Still with us?" },
          messages: { fr: { "kit.idle.warningTitle": "Toujours là ?" } },
        }),
      'idleText.warningTitle and messages["fr"]["kit.idle.warningTitle"] are both set: keep one (idleText is deprecated; messages takes the sentence per language)',
    );
  });
});
