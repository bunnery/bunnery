/**
 * The CAPTCHA widgets end to end in headless Chrome (`Bun.WebView`, CDP):
 * a real `createSecurity` with a proof of work rule on `POST /form` and
 * `POST /api/form`, behind `withSecurity` on a `Bun.serve` at port 0, and
 * pages that load `./challenge/browser` and `./client`, bundled with
 * `Bun.build`, under a strict nonce CSP (`default-src 'none'`, the bundle
 * allowed by its nonce alone).
 *
 * - A form with `attachCaptcha`: its submission is held, solved in a
 *   Worker, and sent with the answer; the app accepts it.
 * - `@bunnery/client` with `captchaRetry({ solve: solveCaptchaProblem })`:
 *   the refused call is solved and retried once, and passes, in a Worker,
 *   with no CSP violation; the same call without the middleware is
 *   refused (the control).
 * - A page whose CSP has no `worker-src blob:`: the Worker is refused and
 *   reported (the harness's negative control: a report would arrive), and
 *   the proof of work is solved on the page's thread instead.
 * - Live (opt-in, `BUN_SECURITY_TEST_CAPTCHA_LIVE=1`, needs the network):
 *   Turnstile's always-passing test site key draws through `renderCaptcha`
 *   and gives its dummy token.
 *
 * CSP violations are collected by the harness: it adds `report-uri
 * /csp-report` to each page's policy. Skips visibly when no Chrome is
 * found (`BUN_CHROME_PATH` overrides the search).
 */
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { captchaProviders } from "../../lib/captcha/providers";
import { powChallenge } from "../../lib/challenge/pow";
import { createSecurity } from "../../lib/engine/security";
import { withSecurity } from "../../lib/serve/index";

/** Where Chrome may be, in search order. */
const CHROME_CANDIDATES = [
  process.env.BUN_CHROME_PATH,
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].filter((path): path is string => typeof path === "string" && path !== "");

/** The first Chrome that exists, if any. */
const chromePath = CHROME_CANDIDATES.find((path) => existsSync(path));
const skipReason =
  chromePath === undefined
    ? "no Chrome found (set BUN_CHROME_PATH)"
    : undefined;
const live = process.env.BUN_SECURITY_TEST_CAPTCHA_LIVE === "1";
const liveSkip =
  skipReason ??
  (live
    ? undefined
    : "set BUN_SECURITY_TEST_CAPTCHA_LIVE=1 to run it (it loads Turnstile from the network)");

/** Turnstile's published test site key that always passes, and the token it gives. */
const TURNSTILE_TEST_KEY = "1x00000000000000000000AA";
const TURNSTILE_DUMMY_TOKEN = "XXXX.DUMMY.TOKEN.XXXX";

/** The page's script: each page runs the part its `data-mode` names, and writes the outcome as JSON into `#result`. */
const PAGE = `
import { createClient } from "@bunnery/client";
import { attachCaptcha, renderCaptcha, solveCaptchaProblem } from "./lib/challenge/browser/index";
import { captchaRetry } from "./lib/client/index";

const Real = globalThis.Worker;
let made = 0;
if (Real !== undefined) {
  globalThis.Worker = class extends Real {
    constructor(...args) {
      super(...args);
      made++;
    }
  };
}
const result = (value) => {
  const out = document.createElement("pre");
  out.id = "result";
  out.textContent = JSON.stringify(value);
  document.body.append(out);
};
const mode = document.body.dataset.mode;

async function main() {
  if (mode === "form") {
    const form = document.getElementById("form");
    const refused = await fetch("/form", { method: "POST" });
    const problem = await refused.json();
    attachCaptcha(form, problem.captcha.providers[0]);
    form.requestSubmit();
    return;
  }
  if (mode === "live") {
    const element = document.getElementById("widget");
    const widget = renderCaptcha(element, {
      provider: "turnstile",
      field: "cf-turnstile-response",
      data: { siteKey: "${TURNSTILE_TEST_KEY}", field: "cf-turnstile-response" },
    }, { nonce: document.body.dataset.nonce });
    result({ token: await widget.token() });
    return;
  }
  const plain = createClient({ baseUrl: location.origin, retry: false });
  const solving = createClient({
    baseUrl: location.origin,
    retry: false,
    middleware: [captchaRetry({ solve: (problem) => solveCaptchaProblem(problem) })],
  });
  const refused = await plain.post("/api/form", { body: { name: "ada" } });
  const passed = await solving.post("/api/form", { body: { name: "ada" } });
  result({
    refused: refused.response.status,
    refusedCode: refused.error?.code,
    passed: passed.response.status,
    data: passed.data,
    made,
  });
}
main().catch((error) => result({ error: String(error) }));
`;

/** A CSP violation report Chrome posted (`report-uri`), as received. */
interface Report {
  /** The path of the page that raised it. */
  page: string;
  /** The directive violated, e.g. `worker-src`. */
  directive: string;
}

/** What a page wrote into `#result`. */
interface Outcome {
  /** The status of the call made without `captchaRetry`. */
  refused?: number;
  /** Its refusal's code. */
  refusedCode?: string;
  /** The status of the call made with it. */
  passed?: number;
  /** What the app answered it. */
  data?: { name: string };
  /** How many Workers the page made. */
  made?: number;
  /** The live lane's token. */
  token?: string;
  /** What went wrong in the page. */
  error?: string;
}

/** Page-side: resolves `#result`'s parsed JSON or the app's text once there, or `null` after `ms`. */
function waitForResult(ms: number): string {
  return `new Promise((resolve) => {
    const deadline = Date.now() + ${ms};
    const check = () => {
      const result = document.getElementById("result");
      if (result) return resolve(result.textContent);
      const app = document.getElementById("app");
      if (app) return resolve(JSON.stringify({ app: app.textContent }));
      if (Date.now() > deadline) return resolve(null);
      setTimeout(check, 50);
    };
    check();
  })`;
}

describe.skipIf(skipReason !== undefined)(
  `CAPTCHA widgets e2e in Chrome${skipReason ? ` — SKIPPED: ${skipReason}` : ""}`,
  () => {
    let server: ReturnType<typeof Bun.serve>;
    let port: number;
    let view: Bun.WebView | undefined;
    let profile: string | undefined;
    const pageConsole: string[] = [];
    const reports: Report[] = [];
    /** What reached the app, by path: the answer field of each accepted form. */
    const accepted: { path: string; altcha: boolean }[] = [];

    beforeAll(async () => {
      const entry = join(import.meta.dir, "..", "..", "captcha-e2e-page.ts");
      const built = await Bun.build({
        entrypoints: [entry],
        files: { [entry]: PAGE },
        target: "browser",
        minify: true,
      });
      if (!built.success) throw new Error(built.logs.map(String).join("\n"));
      const script = await built.outputs[0]!.text();
      const security = createSecurity<Request>({
        policy: {
          captcha: {
            rules: [
              {
                id: "form",
                when: { path: { in: ["/form", "/api/form"] } },
                provider: "pow",
              },
            ],
          },
        },
        logger: () => {},
        captcha: captchaProviders({
          pow: powChallenge({
            secret: "e2e-captcha-pow-secret-0123456789-012345",
            maxNumber: 20_000,
          }),
        }),
      });
      const app = withSecurity(
        security,
        async (request: Request) => {
          const path = new URL(request.url).pathname;
          const type = request.headers.get("content-type") ?? "";
          if (type.includes("json")) {
            const body = (await request.json()) as { name: string };
            accepted.push({ path, altcha: false });
            return Response.json({ name: body.name });
          }
          const form = new URLSearchParams(await request.text());
          accepted.push({ path, altcha: (form.get("altcha") ?? "") !== "" });
          return new Response(
            `<!doctype html><title>Done</title><p id="app">Accepted ${form.get("name") ?? ""}</p>`,
            { headers: { "content-type": "text/html; charset=utf-8" } },
          );
        },
        { logger: () => {}, captcha: { body: true } },
      );
      /** A page of `mode`, under a strict nonce CSP; `worker` allows the Blob worker, `turnstile` its host. */
      const page = (mode: string, worker: boolean, turnstile = false) => {
        const nonce = crypto.randomUUID().replaceAll("-", "");
        const host = turnstile ? " https://challenges.cloudflare.com" : "";
        const csp = [
          "default-src 'none'",
          `script-src 'nonce-${nonce}'${host}`,
          `connect-src 'self'${host}`,
          ...(worker ? ["worker-src blob:"] : []),
          ...(turnstile ? [`frame-src${host}`] : []),
          "form-action 'self'",
          "base-uri 'none'",
          "report-uri /csp-report",
        ].join("; ");
        const form =
          mode === "form"
            ? `<form id="form" method="post" action="/form"><input name="name" value="ada"><button>Send</button></form>`
            : `<div id="widget"></div>`;
        return new Response(
          `<!doctype html><title>${mode}</title><body data-mode="${mode}" data-nonce="${nonce}">${form}<script type="module" nonce="${nonce}" src="/page.js"></script></body>`,
          {
            headers: {
              "content-type": "text/html; charset=utf-8",
              "content-security-policy": csp,
            },
          },
        );
      };
      server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch: async (request, srv) => {
          const url = new URL(request.url);
          if (url.pathname === "/csp-report") {
            const body = (await request.json()) as {
              "csp-report"?: Record<string, string>;
            };
            const report = body["csp-report"] ?? {};
            reports.push({
              page: new URL(report["document-uri"] ?? "http://x/").pathname,
              directive:
                report["effective-directive"] ??
                report["violated-directive"] ??
                "",
            });
            return new Response(null, { status: 204 });
          }
          if (url.pathname === "/page.js") {
            return new Response(script, {
              headers: { "content-type": "text/javascript" },
            });
          }
          if (request.method === "GET") {
            if (url.pathname === "/form-page") return page("form", true);
            if (url.pathname === "/fetch-page") return page("fetch", true);
            if (url.pathname === "/no-worker") return page("fetch", false);
            if (url.pathname === "/live") return page("live", false, true);
          }
          return await app(request, srv);
        },
      });
      port = server.port ?? 0;
      profile = mkdtempSync(join(tmpdir(), "bun-security-captcha-e2e-"));
      view = new Bun.WebView({
        backend: {
          type: "chrome",
          url: false,
          path: chromePath,
          argv: ["--use-gl=disabled"],
        },
        dataStore: { directory: profile },
        width: 1024,
        height: 768,
        console: (type, ...args) => {
          pageConsole.push(`${type}: ${args.map(String).join(" ")}`);
        },
      });
    }, 60_000);

    afterAll(async () => {
      view?.close();
      await server?.stop(true);
      if (profile !== undefined)
        rmSync(profile, { recursive: true, force: true });
    }, 30_000);

    /** Opens `path` and returns what it wrote, or the app's text once it lands. */
    async function open(path: string): Promise<Outcome & { app?: string }> {
      await view!.navigate(`http://127.0.0.1:${port}${path}`);
      // A form page submits itself, and the navigation ends a wait begun on
      // the old document: wait again on the new one.
      const deadline = Date.now() + 45_000;
      let text: string | null = null;
      for (;;) {
        try {
          text = await view!.evaluate<string | null>(
            waitForResult(Math.max(deadline - Date.now(), 0)),
          );
          break;
        } catch (error) {
          if (Date.now() > deadline || !/navigated|closed/i.test(String(error)))
            throw error;
          await Bun.sleep(50);
        }
      }
      if (text === null) {
        throw new Error(
          `${path} wrote no result; page console:\n${pageConsole.join("\n")}`,
        );
      }
      return JSON.parse(text) as Outcome & { app?: string };
    }

    /** Waits up to `ms` for a report from `page`; the reports from it. */
    async function reportsFrom(page: string, ms: number): Promise<Report[]> {
      const deadline = Date.now() + ms;
      while (Date.now() < deadline && !reports.some((r) => r.page === page)) {
        await Bun.sleep(50);
      }
      return reports.filter((r) => r.page === page);
    }

    it("a form with attachCaptcha is held, solved and sent with the answer, and the app accepts it", async () => {
      const landed = await open("/form-page");
      expect(landed).toEqual({ app: "Accepted ada" });
      expect(accepted).toContainEqual({ path: "/form", altcha: true });
    }, 60_000);

    it("captchaRetry with solveCaptchaProblem: refused without it, passes with it, solved in a Worker, with no CSP violation", async () => {
      const outcome = await open("/fetch-page");
      expect(outcome).toEqual({
        refused: 403,
        refusedCode: "captcha_required",
        passed: 200,
        data: { name: "ada" },
        made: 1,
      });
      expect(await reportsFrom("/fetch-page", 1_000)).toEqual([]);
    }, 60_000);

    it("negative control: with no worker-src blob: the Worker is refused and reported, and the page solves on its own thread", async () => {
      const outcome = await open("/no-worker");
      expect(outcome).toMatchObject({ refused: 403, passed: 200 });
      const refused = await reportsFrom("/no-worker", 5_000);
      expect(refused.map((r) => r.directive)).toContain("worker-src");
    }, 60_000);

    describe.skipIf(liveSkip !== undefined)(
      `live: Turnstile's test site key${liveSkip ? ` — SKIPPED: ${liveSkip}` : ""}`,
      () => {
        it("draws through renderCaptcha and gives the dummy token", async () => {
          const outcome = await open("/live");
          expect(outcome).toEqual({ token: TURNSTILE_DUMMY_TOKEN });
        }, 60_000);
      },
    );
  },
);
