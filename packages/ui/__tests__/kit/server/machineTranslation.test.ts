/**
 * `machineTranslation`: what a served UI asks an app's translator for, and
 * when. `"on-demand"` (the default) asks nothing when a page is served, and
 * `POST <basePath>/i18n/<locale>/wanted` asks for the keys a page reports,
 * once each across every page, answering what arrived within the
 * translator's time for one call; `"ahead"` asks for the whole catalogue
 * (`languageSource.test.ts`); `"off"` asks nothing and refuses the route.
 * Through `router.fetch()`, no socket.
 */
import type { TranslateRequest } from "@bunnery/i18n";
import type { I18nLimits } from "@bunnery/i18n/lib/limits";
import { describe, expect, it, spyOn } from "bun:test";
import { createI18n } from "@bunnery/i18n";
import { fakeTranslator } from "@bunnery/i18n/testing";
import { join } from "node:path";
import SECURITY_UI_ENGLISH from "../../../lib/security/english.gen.json" with { type: "json" };
import JOBS_UI_ENGLISH from "../../../lib/jobs/english.gen.json" with { type: "json" };
import DOCS_UI_ENGLISH from "../../../lib/docs/english.gen.json" with { type: "json" };
import AUTH_UI_ENGLISH from "../../../lib/auth/english.gen.json" with { type: "json" };
import {
  MAX_WANTED_BODY_BYTES,
  MAX_WANTED_KEYS,
} from "../../../lib/kit/language";
import { fixtureSecurityUi } from "../../security/server/helpers";
import { fixtureUi as fixtureJobsUi } from "../../jobs/server/helpers";
import { fixtureDocsUi } from "../../docs/server/helpers";
import { fixtureAuthUi } from "../../auth/server/helpers";

const LOCALES_ENTRY = join(
  import.meta.dir,
  "fixtures",
  "locales-app",
  "entry.ts",
);

/** The security UI's CSRF header, which its page sends on every change. */
const CSRF = "x-bun-security-csrf";

const ENGLISH = SECURITY_UI_ENGLISH as Record<string, string>;
const KEYS = Object.keys(ENGLISH);

/** Two of the UI's keys with different English. */
const [ONE, TWO] = KEYS.filter(
  (key, at, all) =>
    at === all.findIndex((other) => ENGLISH[other] === ENGLISH[key]),
) as [string, string];

/** Resolves after `ms`. */
const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/** An app's i18n whose translator records every request and answers `<lang>: <English>`. */
function translating(
  options: {
    answer?: (request: TranslateRequest) => Promise<string> | string;
    limits?: I18nLimits;
  } = {},
) {
  const requests: TranslateRequest[] = [];
  const i18n = createI18n({
    locales: ["en", "de"],
    translate: fakeTranslator(async (request) => {
      requests.push(request);
      return options.answer === undefined
        ? `${request.lang}: ${request.enValue}`
        : options.answer(request);
    }),
    limits: options.limits,
  });
  return { i18n, requests };
}

/** The security UI over the two-language fixture page, with the whole UI's English. */
function securityUi(options: Parameters<typeof fixtureSecurityUi>[0] = {}) {
  return fixtureSecurityUi(options, { entry: LOCALES_ENTRY });
}

/** Posts `body` (JSON unless a string) to `<locale>/wanted`, with the CSRF header unless `headers` say otherwise. */
function post(
  ui: { router: { fetch: (path: string, init?: object) => Promise<Response> } },
  locale: string,
  body: unknown,
  headers: Record<string, string> = { [CSRF]: "1" },
) {
  return ui.router.fetch(`/i18n/${locale}/wanted`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

/** The shell's config for `headers`. */
async function shellConfig(
  ui: { router: { fetch: (path: string, init?: object) => Promise<Response> } },
  headers: Record<string, string> = {},
) {
  const html = await (await ui.router.fetch("/", { headers })).text();
  const json =
    /<script type="application\/json"[^>]*>([\s\S]*?)<\/script>/.exec(
      html,
    )![1]!;
  return JSON.parse(json) as {
    i18n: {
      messages: Record<string, Record<string, string>>;
      onDemand?: { csrfHeader: string | null } | null;
    };
  };
}

describe('machineTranslation "on-demand", the default', () => {
  it("asks nothing when a page is served, and tells the page to report what it lacks", async () => {
    const { i18n, requests } = translating();
    const ui = securityUi({ i18n });
    const config = await shellConfig(ui, { "accept-language": "de" });
    expect(config.i18n.onDemand).toEqual({ csrfHeader: CSRF });
    await (await ui.router.fetch("/i18n/de.json")).text();
    await sleep(80);
    expect(requests).toEqual([]);
  });

  it("asks for the keys a page reports, and answers their translations", async () => {
    const { i18n, requests } = translating();
    const ui = securityUi({ i18n });
    const response = await post(ui, "de", { keys: [ONE, TWO] });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({
      messages: { [ONE]: `de: ${ENGLISH[ONE]}`, [TWO]: `de: ${ENGLISH[TWO]}` },
    });
    expect(requests.map((each) => each.message).sort()).toEqual(
      [ONE, TWO].sort(),
    );
    // A page served after has them in its config.
    const config = await shellConfig(ui, { "accept-language": "de" });
    expect(config.i18n.messages.de?.[ONE]).toBe(`de: ${ENGLISH[ONE]}`);
  });

  it("asks once for a key two pages report at once, and answers both", async () => {
    const { i18n, requests } = translating({
      answer: async (request) => {
        await sleep(40);
        return `${request.lang}: ${request.enValue}`;
      },
    });
    const ui = securityUi({ i18n });
    const [first, second] = await Promise.all([
      post(ui, "de", { keys: [ONE, TWO] }),
      post(ui, "de", { keys: [ONE] }),
    ]);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(((await second.json()) as { messages: object }).messages).toEqual({
      [ONE]: `de: ${ENGLISH[ONE]}`,
    });
    expect(((await first.json()) as { messages: object }).messages).toEqual({
      [ONE]: `de: ${ENGLISH[ONE]}`,
      [TWO]: `de: ${ENGLISH[TWO]}`,
    });
    expect(requests.filter((each) => each.message === ONE)).toHaveLength(1);
    expect(requests).toHaveLength(2);
    // Asked again later: answered from what arrived, nothing asked.
    await (await post(ui, "de", { keys: [ONE, TWO] })).json();
    expect(requests).toHaveLength(2);
  });

  it("asks nothing for a key the UI's own messages give, and answers it", async () => {
    const { i18n, requests } = translating();
    const ui = securityUi({ i18n, messages: { de: { [ONE]: "Eigener" } } });
    const response = await post(ui, "de", { keys: [ONE] });
    expect(await response.json()).toEqual({ messages: { [ONE]: "Eigener" } });
    await sleep(80);
    expect(requests).toEqual([]);
  });

  it("waits no longer than the translator's time for one call, then answers what arrived", async () => {
    // A translator that never answers: each call times out at 150 ms and
    // is tried three times more after backoffs, well over a second in all.
    const { i18n } = translating({
      answer: () => new Promise<string>(() => {}),
      limits: { timeoutMs: 150 },
    });
    const ui = securityUi({ i18n });
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    try {
      const started = performance.now();
      const response = await post(ui, "de", { keys: [ONE] });
      const took = performance.now() - started;
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ messages: {} });
      expect(took).toBeGreaterThanOrEqual(140);
      expect(took).toBeLessThan(1_200);
    } finally {
      i18n.close();
      warn.mockRestore();
    }
  });

  it("answers English's keys without asking, as English is the text itself", async () => {
    const { i18n, requests } = translating();
    const ui = securityUi({ i18n });
    const response = await post(ui, "en", { keys: [ONE] });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ messages: {} });
    expect(requests).toEqual([]);
  });

  it("refuses what it does not take, and asks nothing for it", async () => {
    const { i18n, requests } = translating();
    const ui = securityUi({ i18n });
    const cases: [string, Promise<Response>, number, string][] = [
      [
        "an unknown key",
        post(ui, "de", { keys: [ONE, "kit.nothing"] }),
        400,
        "BAD_REQUEST",
      ],
      [
        `more than ${MAX_WANTED_KEYS} keys`,
        post(ui, "de", { keys: KEYS.slice(0, MAX_WANTED_KEYS + 1) }),
        400,
        "BAD_REQUEST",
      ],
      [
        "a body over the limit",
        post(
          ui,
          "de",
          `{"keys":[${'"x",'.repeat(MAX_WANTED_BODY_BYTES / 4)}"x"]}`,
        ),
        400,
        "BAD_REQUEST",
      ],
      [
        "a body that is not { keys }",
        post(ui, "de", ["a"]),
        400,
        "BAD_REQUEST",
      ],
      [
        "keys that are not strings",
        post(ui, "de", { keys: [1] }),
        400,
        "BAD_REQUEST",
      ],
      ["a body that is not JSON", post(ui, "de", "{ nope"), 400, "BAD_REQUEST"],
      [
        "no CSRF header",
        post(ui, "de", { keys: [ONE] }, {}),
        403,
        "CSRF_REJECTED",
      ],
      [
        "a cross-site request",
        post(
          ui,
          "de",
          { keys: [ONE] },
          { [CSRF]: "1", "sec-fetch-site": "cross-site" },
        ),
        403,
        "CSRF_REJECTED",
      ],
      [
        "a body that is not application/json",
        ui.router.fetch("/i18n/de/wanted", {
          method: "POST",
          headers: { [CSRF]: "1", "content-type": "text/plain" },
          body: JSON.stringify({ keys: [ONE] }),
        }),
        415,
        "UNSUPPORTED_MEDIA_TYPE",
      ],
      [
        "a language not offered",
        post(ui, "fr", { keys: [ONE] }),
        404,
        "NOT_FOUND",
      ],
      [
        "a locale that is not a tag",
        post(ui, "x!", { keys: [ONE] }),
        404,
        "NOT_FOUND",
      ],
    ];
    for (const [what, sent, status, code] of cases) {
      const response = await sent;
      const body = (await response.json()) as { code?: string };
      expect([what, response.status, body.code]).toEqual([what, status, code]);
    }
    await sleep(80);
    expect(requests).toEqual([]);
  });

  it("runs behind the UI's middleware and authorize", async () => {
    const { i18n, requests } = translating();
    const seen: string[] = [];
    const ui = securityUi({
      i18n,
      middleware: [
        (req, _res, next) => {
          seen.push(`${req.method} ${req.path}`);
          next();
        },
      ],
      authorize: () => ({ allow: false, status: 403 }),
    });
    const response = await post(ui, "de", { keys: [ONE] });
    expect(response.status).toBe(403);
    expect(seen).toEqual(["POST /i18n/de/wanted"]);
    expect(requests).toEqual([]);
  });

  it("is not answered for another method", async () => {
    const { i18n } = translating();
    const ui = securityUi({ i18n });
    const response = await ui.router.fetch("/i18n/de/wanted");
    expect(response.status).toBe(404);
  });
});

describe('machineTranslation "off"', () => {
  it("asks nothing, still shows what the app's sources load, and refuses a page's report", async () => {
    const requests: TranslateRequest[] = [];
    const i18n = createI18n({
      locales: ["en", "de"],
      messages: { de: async () => ({ [ONE]: "Geladen" }) },
      translate: fakeTranslator((request) => {
        requests.push(request);
        return `${request.lang}: ${request.enValue}`;
      }),
    });
    const ui = securityUi({ i18n, machineTranslation: "off" });
    const config = await shellConfig(ui, { "accept-language": "de" });
    expect(config.i18n.onDemand).toBeNull();
    expect(config.i18n.messages.de?.[ONE]).toBe("Geladen");
    const response = await post(ui, "de", { keys: [TWO] });
    expect(response.status).toBe(404);
    await sleep(80);
    expect(requests).toEqual([]);
  });
});

describe('machineTranslation "ahead"', () => {
  it("does not tell the page to report what it lacks, and still answers a report", async () => {
    const { i18n } = translating();
    const ui = securityUi({ i18n, machineTranslation: "ahead" });
    const config = await shellConfig(ui, { "accept-language": "de" });
    expect(config.i18n.onDemand).toBeNull();
    const response = await post(ui, "de", { keys: [ONE] });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      messages: { [ONE]: `de: ${ENGLISH[ONE]}` },
    });
  });
});

describe("without a translator", () => {
  it("tells the page nothing and refuses a report", async () => {
    const ui = securityUi({ i18n: createI18n({ locales: ["en", "de"] }) });
    const config = await shellConfig(ui, { "accept-language": "de" });
    expect(config.i18n.onDemand).toBeNull();
    expect((await post(ui, "de", { keys: [ONE] })).status).toBe(404);
  });
});

describe("the option refused", () => {
  const { i18n } = translating();
  it.each([
    [
      { i18n, machineTranslation: "later" },
      'machineTranslation must be "on-demand", "ahead" or "off"',
    ],
    [
      { machineTranslation: "ahead" },
      "machineTranslation needs i18n with a translator",
    ],
    [
      {
        i18n: createI18n({ locales: ["en", "de"] }),
        machineTranslation: "off",
      },
      "machineTranslation needs i18n with a translator",
    ],
    [
      { messages: { de: async () => ({}) }, machineTranslation: "on-demand" },
      "machineTranslation needs i18n with a translator",
    ],
  ])("%p", (options, message) => {
    expect(() => securityUi(options as never)).toThrow(message);
  });
});

describe("every served UI", () => {
  const { i18n } = translating();
  /** A key of each UI's own English, and that English. */
  const first = (english: Record<string, string>): [string, string] =>
    Object.entries(english)[0]!;
  it.each([
    [
      "jobs",
      () => fixtureJobsUi({ i18n, csrfHeader: "x-jobs-csrf" }),
      "x-jobs-csrf",
      first(JOBS_UI_ENGLISH),
    ],
    ["docs", () => fixtureDocsUi({ i18n }), null, first(DOCS_UI_ENGLISH)],
    ["auth", () => fixtureAuthUi({ i18n }), null, first(AUTH_UI_ENGLISH)],
  ] as const)(
    "%s takes the option and answers a page's report",
    async (_ui, make, header, [key, english]) => {
      const ui = make();
      const config = await shellConfig(ui as never, {
        "accept-language": "de",
      });
      expect(config.i18n.onDemand).toEqual({ csrfHeader: header });
      const response = await post(
        ui as never,
        "de",
        { keys: [key] },
        header === null ? {} : { [header]: "1" },
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        messages: { [key]: `de: ${english}` },
      });
    },
  );
});
