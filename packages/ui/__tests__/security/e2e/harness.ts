/**
 * The security UI's e2e harness (PR-U6): the REAL app (`app/security/main.tsx`,
 * built in memory) served by `securityUi()` beside a real
 * `createSecurityApi()` on a @bunnery/common adapter bound to port 0, driven in
 * headless Chrome through `Bun.WebView`.
 *
 * The host is what a real one would be:
 *
 * - **Operators** come from an `op` cookie (`alice` by default; `bob` is the
 *   second operator an approval needs), both owners on `global`; a `name`
 *   cookie names the operator (else the id, capitalised), and
 *   `operatorNames` names the others from {@link DIRECTORY}.
 * - **Step-up** is the host's own page, `/step-up`: it sets a one-time
 *   `stepped` cookie, posts `bun-security:step-up` to the opener and closes,
 *   as `stepUp.ts` documents; the API's `stepUp.verify` takes each value
 *   once, so every step-up is a fresh one.
 * - **Two-person approvals** are on: a dangerous change waits for the other
 *   operator.
 * - **The UI's step-up page** (`/security/step-up`, #937) runs over a fake
 *   step-up handler at `/fake-step-up` (`fakeStepUp.ts`), which answers the
 *   handler's HTTP contract with no better-auth and sets the same `stepped`
 *   cookie once confirmed. The API names it as its challenge when the host
 *   is started with `challenge: "ui"`.
 * - **Partners** are served from a registry on the API's own store.
 * - **Agents** are served (an ephemeral store is allowed), and **alerts**
 *   deliver in process; `/hook` is a loopback webhook that records what it
 *   receives.
 *
 * Skips visibly when no Chrome is found (`BUN_CHROME_PATH` overrides the
 * search).
 */
import type { RouterHandler } from "@bunnery/common";
import type { SecurityApi } from "@bunnery/security/control";
import type {
  SecurityUi,
  SecurityUiOptions,
} from "../../../lib/security/types";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BunHttpAdapter, noopLogger } from "@bunnery/common";
import { DEFAULT_ENTRY } from "../../../lib/security/assets";
import { createSecurityUi } from "../../../lib/security/securityUi";
import { chromeProfile } from "../../jobs/e2e/profile";
import type { FakeStepUp } from "./fakeStepUp";
import { partnerRegistry } from "@bunnery/security/partners";
import { memoryStore } from "@bunnery/security/store";
import { memorySecurityApi } from "../server/helpers";
import { mountFakeStepUp } from "./fakeStepUp";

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
export const chromePath = CHROME_CANDIDATES.find((path) => existsSync(path));

/**
 * An open dialog: the kit's are native `<dialog>` elements. A closed one does
 * not count: the idle popup stays in the document closed, and the kit's
 * Dialog stays, closed, while it fades out.
 */
export const DIALOG =
  "dialog[open],[role=dialog]:not(dialog),[role=alertdialog]:not(dialog)";

/** The suite's name, saying when it skips. */
export function suiteName(name: string): string {
  return `${name}${chromePath === undefined ? " — SKIPPED: no Chrome found (set BUN_CHROME_PATH)" : ""}`;
}

/** The page the API's `401 step_up_required` names; the host's own. */
const STEP_UP_PAGE = `<!doctype html><meta charset="utf-8"><title>Step-up</title>
<p>Second factor verified.</p>
<script>
document.cookie = "stepped=" + crypto.randomUUID() + "; path=/; SameSite=Strict";
window.opener && window.opener.postMessage({ type: "bun-security:step-up", ok: true }, location.origin);
setTimeout(() => window.close(), 50);
</script>`;

/** The operators' names in the host's directory (`operatorNames`). */
export const DIRECTORY: Readonly<Record<string, string>> = {
  alice: "Alice Adams",
  bob: "Bob Brown",
};

/** A step-up page the operator closes before confirming: it posts nothing. */
const CLOSED_STEP_UP_PAGE = `<!doctype html><meta charset="utf-8"><title>Step-up</title>
<p>Closing.</p>
<script>
setTimeout(() => window.close(), 50);
</script>`;

/** A call's answer, or a throw naming it when its status is not `2xx`. */
export function ok<T extends { status: number; body: any }>(
  answer: T,
  what: string,
): T {
  if (answer.status < 200 || answer.status > 299) {
    throw new Error(`${what}: ${answer.status} ${JSON.stringify(answer.body)}`);
  }
  return answer;
}

/** A cookie's value from a request. */
function cookieOf(header: string | null, name: string): string | undefined {
  for (const part of (header ?? "").split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return undefined;
}

/** What the webhook received. */
export interface HookCall {
  /** The headers, lower-cased. */
  readonly headers: Record<string, string>;
  /** The body. */
  readonly body: string;
}

/** A running host and a browser on it. */
export interface Host {
  /** The origin, `http://127.0.0.1:<port>`. */
  readonly origin: string;
  /** The API. */
  readonly api: SecurityApi;
  /** The active view. */
  readonly view: () => Bun.WebView;
  /** Makes the view of width `width` the active one. */
  readonly at: (width: number) => void;
  /** What the loopback webhook received. */
  readonly hook: HookCall[];
  /** The step-ups taken so far. */
  readonly stepUps: () => number;
  /** The fake step-up handler behind the UI's step-up page. */
  readonly stepUpHandler: FakeStepUp;
  /** Makes the next `count` step-up pages close without confirming, as an operator closing the window does. */
  readonly closeStepUps: (count: number) => void;
  /** The page's console so far. */
  readonly console: string[];
  /** An operator's call to the API (server-side, as `op`; `stepped`: with a fresh step-up). */
  readonly call: (
    method: string,
    path: string,
    body?: unknown,
    op?: string,
    stepped?: boolean,
  ) => Promise<{ status: number; body: any }>;
  /** Signs the browser in as `op` (the cookie). */
  readonly as: (op: string) => Promise<void>;
  /** Opens `path` under the UI and waits for `selector`. */
  readonly open: (
    path: string,
    selector: string,
    text?: string,
  ) => Promise<void>;
  /** Waits for `selector` (with `text`), or fails with the page's console. */
  readonly waitFor: (
    selector: string,
    text?: string,
    ms?: number,
  ) => Promise<void>;
  /** Waits until no element matches `selector`. */
  readonly waitGone: (selector: string, ms?: number) => Promise<void>;
  /** Clicks `selector`. */
  readonly click: (selector: string) => Promise<void>;
  /** Clicks the button (or link) named `name`, inside `within` when given ({@link DIALOG} for a dialog). */
  readonly clickButton: (name: string, within?: string) => Promise<void>;
  /** Replaces the text of the input `selector` with `text`, typed. */
  readonly fill: (selector: string, text: string) => Promise<void>;
  /** Picks `value` in the select `selector`. */
  readonly pick: (selector: string, value: string) => Promise<void>;
  /** Evaluates `script` in the page. */
  readonly evaluate: <T>(script: string) => Promise<T>;
  /** Moves the API's clock `ms` ahead (with `idle`). */
  readonly advance: (ms: number) => void;
  /** The session ids the API's `sessions.end` ended (with `idle`). */
  readonly ended: string[];
  /** The UI's server. */
  readonly ui: SecurityUi;
  /** Every view, in the order of `sizes`. */
  readonly views: readonly Bun.WebView[];
  /** Stops everything. */
  readonly close: () => Promise<void>;
}

/** Page-side: resolves `true` once `selector` exists (with `text`), `false` after `ms`. */
function waitForScript(selector: string, ms: number, text: string): string {
  return `new Promise((resolve) => {
    const deadline = Date.now() + ${ms};
    const check = () => {
      const element = [...document.querySelectorAll(${JSON.stringify(selector)})]
        .find((el) => ${JSON.stringify(text)} === "" || el.textContent.includes(${JSON.stringify(text)}));
      if (element) return resolve(true);
      if (Date.now() > deadline) return resolve(false);
      setTimeout(check, 50);
    };
    check();
  })`;
}

/** Starts the host and a browser on it. */
export async function startHost(
  label: string,
  options: {
    /** The viewport sizes, one view each (the first is active). Default 1280 × 900. */
    sizes?: readonly (readonly [number, number])[];
    /**
     * The page the API's `401 step_up_required` names: `"host"` (the
     * default) the host's own `/step-up`, which confirms at once; `"ui"` the
     * UI's step-up page over the fake handler.
     */
    challenge?: "host" | "ui";
    /** A handler run before the API's on its requests (a test holding one back, say). */
    beforeApi?: RouterHandler;
    /**
     * The idle timeout (PR-IT5): operators carry a session id (the `sid`
     * cookie, `s1` by default), the API gets the `sessions` hooks (`end`
     * records the session; the password `right` and the code `123456`
     * unlock) and a clock {@link Host.advance} moves.
     */
    idle?: boolean;
    /** The API's two-person approvals. Default `"two-person"`. */
    approvals?: "off" | "two-person";
    /** More of `securityUi()`'s options: a custom `theme`, a `title`. */
    ui?: Pick<SecurityUiOptions, "theme" | "title" | "idleText">;
    /** Adds routes of the test's own (a host page) before the server listens. */
    routes?: (app: BunHttpAdapter, ui: SecurityUi) => void | Promise<void>;
  } = {},
): Promise<Host> {
  const used = new Set<string>();
  let stepUps = 0;
  let closing = 0;
  const artefacts = mkdtempSync(join(tmpdir(), "bun-ui-sec-e2e-art-"));
  let offset = 0;
  const ended: string[] = [];
  // The partner clients share the API's store, so the Partners screens show.
  const store = memoryStore();
  const partners = partnerRegistry({ store });
  const api = await memorySecurityApi({
    store,
    partners,
    basePath: "/sec-api",
    owners: ["alice", "bob"],
    allowWithoutStepUp: undefined,
    approvals: options.approvals ?? "two-person",
    // The directory's names, which every screen naming who acted shows.
    operatorNames: (ids) =>
      Object.fromEntries(
        ids.flatMap((id) =>
          Object.hasOwn(DIRECTORY, id) ? [[id, DIRECTORY[id]]] : [],
        ),
      ),
    authenticate: (req) => {
      const cookie = req.request.headers.get("cookie");
      const op = cookieOf(cookie, "op") ?? "alice";
      // A `name` cookie names the operator (a long name, for the header).
      const name = cookieOf(cookie, "name");
      return {
        id: op,
        name: name === undefined ? op[0]!.toUpperCase() + op.slice(1) : name,
        ...(options.idle === true
          ? { sessionId: cookieOf(cookie, "sid") ?? "s1" }
          : {}),
      };
    },
    ...(options.idle === true
      ? {
          now: () => Date.now() + offset,
          sessions: {
            end: (operator) => {
              ended.push(operator.sessionId ?? "");
            },
            factors: () => ["password", "totp"] as const,
            verify: (_req, _operator, given) =>
              (given.password === undefined || given.password === "right") &&
              (given.code === undefined || given.code === "123456"),
          },
        }
      : {}),
    stepUp: {
      verify: (req) => {
        const value = cookieOf(req.request.headers.get("cookie"), "stepped");
        if (value === undefined || used.has(value)) return false;
        used.add(value);
        stepUps++;
        return true;
      },
      challenge: () =>
        options.challenge === "ui" ? "/security/step-up" : "/step-up",
    },
    agents: { allowEphemeralStore: true, artefacts: { dir: artefacts } },
    alerts: {},
  });
  const hook: HookCall[] = [];
  const app = new BunHttpAdapter(0, { logger: noopLogger });
  if (options.beforeApi !== undefined) app.use(api.basePath, options.beforeApi);
  app.use(api.basePath, api.router);
  let origin = "";
  const stepUpHandler = mountFakeStepUp(app, "/fake-step-up", () => origin);
  app.get("/step-up", (_req, res) => {
    const closes = closing > 0;
    if (closes) closing--;
    res
      .status(200)
      .set("content-type", "text/html; charset=utf-8")
      .send(closes ? CLOSED_STEP_UP_PAGE : STEP_UP_PAGE);
  });
  // A plain page of the host's, to set cookies on before the app loads.
  app.get("/blank", (_req, res) => {
    res
      .status(200)
      .set("content-type", "text/html; charset=utf-8")
      .send("<!doctype html><title>blank</title>");
  });
  app.post("/hook", (req, res) => {
    const headers: Record<string, string> = {};
    req.request.headers.forEach((value, key) => {
      headers[key] = value;
    });
    // @bunnery/common has read the body already: its parsed form is kept.
    hook.push({
      headers,
      body:
        typeof req.body === "string"
          ? req.body
          : JSON.stringify(req.body ?? null),
    });
    res.status(204).send("");
  });
  const ui = createSecurityUi(
    {
      api,
      basePath: "/security",
      title: "Security e2e",
      stepUp: { endpoint: stepUpHandler.endpoint },
      dev: true,
      logger: noopLogger,
      ...options.ui,
    },
    { entry: DEFAULT_ENTRY },
  );
  await options.routes?.(app, ui);
  app.use(ui.basePath, ui.router);
  const server = await app.listen(0);
  origin = `http://127.0.0.1:${server.port}`;
  const warm = await fetch(`${origin}/security`);
  if (warm.status !== 200) throw new Error(`the shell answered ${warm.status}`);
  const pageConsole: string[] = [];
  const sizes = options.sizes ?? [[1280, 900]];
  // One view per size: this Chrome has no device-metrics override, so a
  // view keeps the size it was made with.
  const profiles = sizes.map(([width]) =>
    chromeProfile(`security-${label}-${width}`),
  );
  const views = sizes.map(
    ([width, height], index) =>
      new Bun.WebView({
        backend: {
          type: "chrome",
          url: false,
          path: chromePath,
          argv: ["--use-gl=disabled"],
        },
        dataStore: profiles[index]!.dataStore,
        width,
        height,
        console: (type, ...args) => {
          pageConsole.push(`${type}: ${args.map(String).join(" ")}`);
        },
      }),
  );
  let view = views[0]!;
  const waitFor = async (selector: string, text = "", ms = 20_000) => {
    if (!(await view.evaluate<boolean>(waitForScript(selector, ms, text)))) {
      const shown = await view.evaluate<string>(
        "document.querySelector('main')?.textContent?.slice(0, 600) ?? document.body.textContent.slice(0, 600)",
      );
      throw new Error(
        `${selector}${text === "" ? "" : ` with “${text}”`} never appeared at ${view.url}\nshown: ${shown}\nconsole:\n${pageConsole.slice(-20).join("\n")}`,
      );
    }
  };
  const call: Host["call"] = async (
    method,
    path,
    body,
    op = "alice",
    stepped = false,
  ) => {
    const response = await fetch(`${origin}${api.basePath}${path}`, {
      method,
      headers: {
        "content-type": "application/json",
        "x-bun-security-csrf": "1",
        // A session of its own (with `idle`): one an earlier test's moved
        // clock ended stays ended, whatever order the tests run in.
        cookie: `op=${op}; sid=call-${crypto.randomUUID()}${stepped ? `; stepped=${crypto.randomUUID()}` : ""}`,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    let parsed: unknown = text;
    try {
      parsed = text === "" ? undefined : JSON.parse(text);
    } catch {
      // Not JSON: kept as text.
    }
    return { status: response.status, body: parsed };
  };
  return {
    origin,
    api,
    advance: (ms) => {
      offset += ms;
    },
    ended,
    ui,
    views,
    view: () => view,
    at: (width) => {
      const index = sizes.findIndex(([w]) => w === width);
      if (index === -1) throw new Error(`no view ${width} px wide`);
      view = views[index]!;
    },
    hook,
    stepUpHandler,
    stepUps: () => stepUps,
    closeStepUps: (count) => {
      closing = count;
    },
    console: pageConsole,
    call,
    as: async (op) => {
      // Every view has a profile of its own, so each gets the cookie.
      for (const each of views) {
        await each.navigate(`${origin}/blank`);
        await each.evaluate(
          `document.cookie = "op=${op}; path=/; SameSite=Strict"`,
        );
      }
    },
    open: async (path, selector, text) => {
      await view.navigate(`${origin}/security${path}`);
      await waitFor(selector, text);
    },
    waitFor,
    waitGone: async (selector, ms = 20_000) => {
      const deadline = Date.now() + ms;
      while (Date.now() < deadline) {
        if (
          (await view.evaluate<number>(
            `document.querySelectorAll(${JSON.stringify(selector)}).length`,
          )) === 0
        )
          return;
        await Bun.sleep(50);
      }
      throw new Error(`${selector} never went at ${view.url}`);
    },
    click: async (selector) => {
      await waitFor(selector);
      // Scrolled to the middle first: a control below the fold is not
      // "actionable" to the view until it is in sight.
      const at = await view.evaluate<{ x: number; y: number }>(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        el.scrollIntoView({ block: "center" });
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      })()`);
      await view.click(at.x, at.y);
    },
    clickButton: async (name, within) => {
      const find = `(() => {
        const roots = ${JSON.stringify(within ?? "")} === "" ? [document] : [...document.querySelectorAll(${JSON.stringify(within ?? "")})];
        for (const root of roots) {
          for (const el of root.querySelectorAll("button, a, [role=button], [role=tab]")) {
            if (el.textContent.trim() !== ${JSON.stringify(name)} && el.getAttribute("aria-label") !== ${JSON.stringify(name)}) continue;
            if (el.disabled) continue;
            el.scrollIntoView({ block: "center" });
            const r = el.getBoundingClientRect();
            return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
          }
        }
        return null;
      })()`;
      const deadline = Date.now() + 20_000;
      let at: { x: number; y: number } | null = null;
      while (at === null && Date.now() < deadline) {
        at = await view.evaluate<{ x: number; y: number } | null>(find);
        if (at === null) await Bun.sleep(50);
      }
      if (at === null) {
        throw new Error(
          `no enabled button “${name}”${within === undefined ? "" : ` in ${within}`} at ${view.url}\nconsole:\n${pageConsole.slice(-20).join("\n")}`,
        );
      }
      await view.click(at.x, at.y);
    },
    fill: async (selector, text) => {
      await waitFor(selector);
      await view.evaluate(
        `(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.focus(); el.select?.(); })()`,
      );
      if (text === "") await view.press("Backspace");
      else await view.type(text);
    },
    pick: async (selector, value) => {
      await waitFor(selector);
      await view.evaluate(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set;
        set.call(el, ${JSON.stringify(value)});
        el.dispatchEvent(new Event("change", { bubbles: true }));
      })()`);
    },
    evaluate: (script) => view.evaluate(script),
    close: async () => {
      for (const each of views) each.close();
      api.live.close();
      for (const profile of profiles) await profile.remove();
      await app.close();
      api.close();
      await partners.close();
      rmSync(artefacts, { recursive: true, force: true });
    },
  };
}
