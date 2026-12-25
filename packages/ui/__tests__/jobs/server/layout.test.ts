/**
 * The `layout` option (#785) through the real routers, socket-free: every UI
 * (`jobsUi()`, `docsUi()`, `securityUi()`, `authUi()`) hands the browser the checked layout, centred by
 * default, refuses a bad one with its own `ConfigError`, and serves nothing
 * else for it: no stylesheet and no change to the CSP. The list of UIs is the
 * rule's check: a new UI goes in it.
 */
import { ConfigError as CommonConfigError } from "@bunnery/common";
import { ConfigError as JobsConfigError } from "@bunnery/jobs";
import { describe, expect, it } from "bun:test";
import {
  fetchShell as fetchDocsShell,
  fixtureDocsUi,
} from "../../docs/server/helpers";
import {
  fetchSecurityShell,
  fixtureSecurityUi,
} from "../../security/server/helpers";
import { authUiConfigOf } from "../../../lib/auth/authUi";
import {
  fetchAuthShell,
  fixtureAuthUi,
  hosted,
} from "../../auth/server/helpers";
import { fetchShell, fixtureUi } from "./helpers";

/** What the cases read of a UI: its checked layout, and its router. */
interface LayoutUi {
  /** The checked config's layout. */
  config: { layout: unknown };
  /** Answers the shell at `/`. */
  router: { fetch: (input: string, init?: RequestInit) => Promise<Response> };
}

/**
 * The sign-in pages as {@link LayoutUi}: their config is made at the first
 * request (it describes the better-auth instance), so the adapter asks for
 * the shell once before reading it, and they are served where they are
 * mounted.
 */
async function authLayoutUi(options: object = {}): Promise<LayoutUi> {
  const ui = fixtureAuthUi(options);
  const app = hosted(ui);
  const router = {
    fetch: (input: string, init?: RequestInit) =>
      app.fetch(`${ui.basePath}${input === "/" ? "/sign-in" : input}`, init),
  };
  await router.fetch("/");
  const config = await authUiConfigOf(ui)!;
  return { config, router };
}

/** The UIs under test, each over its fixture bundle, with the error it throws. */
const UIS = [
  [
    "jobsUi()",
    (options: object = {}) => fixtureUi(options),
    fetchShell,
    JobsConfigError,
  ],
  [
    "docsUi()",
    (options: object = {}) => fixtureDocsUi(options),
    fetchDocsShell,
    CommonConfigError,
  ],
  [
    "securityUi()",
    (options: object = {}) => fixtureSecurityUi(options),
    fetchSecurityShell,
    CommonConfigError,
  ],
  ["authUi()", authLayoutUi, fetchAuthShell, CommonConfigError],
] as const;

for (const [name, make, shellOf, ConfigError] of UIS) {
  describe(`${name} layout`, () => {
    it("is centred content at 1400px when unset", async () => {
      const ui = await make();
      expect(ui.config.layout).toEqual({
        align: "center",
        scope: "content",
        maxWidth: 1400,
        density: "compact",
      });
      const { shell } = await shellOf(ui.router, "/");
      expect((shell.config as { layout: unknown }).layout).toEqual(
        ui.config.layout,
      );
    });

    it("hands the browser the checked layout, frozen", async () => {
      const ui = await make({ layout: { align: "right", scope: "page" } });
      expect(ui.config.layout).toEqual({
        align: "right",
        scope: "page",
        maxWidth: 1400,
        density: "compact",
      });
      expect(Object.isFrozen(ui.config.layout)).toBe(true);
      const { shell } = await shellOf(ui.router, "/");
      expect((shell.config as { layout: unknown }).layout).toEqual({
        align: "right",
        scope: "page",
        maxWidth: 1400,
        density: "compact",
      });
    });

    it('takes density "comfortable" and hands it to the browser', async () => {
      const ui = await make({ layout: { density: "comfortable" } });
      expect(ui.config.layout).toEqual({
        align: "center",
        scope: "content",
        maxWidth: 1400,
        density: "comfortable",
      });
      const { shell } = await shellOf(ui.router, "/");
      expect(
        (shell.config as { layout: { density: string } }).layout.density,
      ).toBe("comfortable");
    });

    it("adds no stylesheet and leaves the CSP as it is (control: no layout)", async () => {
      const plain = await shellOf((await make()).router, "/");
      const laid = await shellOf(
        (
          await make({
            layout: { align: "left", maxWidth: 900, density: "comfortable" },
          })
        ).router,
        "/",
      );
      expect(laid.shell.styles).toEqual(plain.shell.styles);
      const csp = (response: Response) =>
        response.headers
          .get("content-security-policy")!
          .replace(/'nonce-[^']+'/, "'nonce-…'");
      expect(csp(laid.response)).toBe(csp(plain.response));
      expect(csp(laid.response)).toContain("style-src 'self';");
    });

    it("refuses a bad layout with its own ConfigError", async () => {
      for (const [layout, message] of [
        ["center", "layout must be an object"],
        [{ align: "middle" }, "layout.align must be"],
        [{ scope: "nav" }, "layout.scope must be"],
        [{ maxWidth: 100 }, "layout.maxWidth must be"],
        [{ width: 1200 }, 'layout: unknown key "width"'],
        [{ density: "cosy" }, "layout.density must be"],
      ] as const) {
        const made = (async () => make({ layout }))();
        await expect(made).rejects.toThrow(ConfigError);
        await expect((async () => make({ layout }))()).rejects.toThrow(message);
      }
    });
  });
}
