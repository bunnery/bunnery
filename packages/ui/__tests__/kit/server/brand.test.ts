/**
 * The `brand` option through the real routers, socket-free: every served UI
 * (`jobsUi()`, `docsUi()`, `securityUi()`) checks it with the kit's one
 * function, hands the browser the checked brand, ends the page's `<title>`
 * with its name, refuses a bad one with its own `ConfigError` in the same
 * words, and changes nothing else (no stylesheet, the same CSP). The list of
 * UIs is the rule's check: a new UI goes in it.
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
import { fetchShell, fixtureUi } from "../../jobs/server/helpers";

/** The UIs under test, each over its fixture bundle, with its title and the error it throws. */
const UIS = [
  [
    "jobsUi()",
    (options: object = {}) => fixtureUi(options),
    fetchShell,
    JobsConfigError,
    "Jobs",
  ],
  [
    "docsUi()",
    (options: object = {}) => fixtureDocsUi(options),
    fetchDocsShell,
    CommonConfigError,
    "API docs",
  ],
  [
    "securityUi()",
    (options: object = {}) => fixtureSecurityUi(options),
    fetchSecurityShell,
    CommonConfigError,
    "Security",
  ],
] as const;

/** A one-pixel SVG, inline. */
const SVG = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E";

/** The text of the page's `<title>`. */
function titleOf(html: string): string | undefined {
  return /<title>([^<]*)<\/title>/.exec(html)?.[1];
}

for (const [name, make, shellOf, ConfigError, title] of UIS) {
  describe(`${name} brand`, () => {
    it("is null when unset, and the title is the UI's alone (control)", async () => {
      const ui = make();
      expect((ui.config as { brand?: unknown }).brand).toBeNull();
      const { shell, html } = await shellOf(ui.router, "/");
      expect((shell.config as { brand?: unknown }).brand).toBeNull();
      expect(titleOf(html)).toBe(title);
    });

    it("hands the browser the checked brand, frozen, every key present", async () => {
      const ui = make({
        brand: {
          name: "Acme",
          logo: "/brand/logo.svg",
          logoDark: SVG,
          homeUrl: "https://acme.example",
        },
      });
      const expected = {
        name: "Acme",
        logo: "/brand/logo.svg",
        logoDark: SVG,
        homeUrl: "https://acme.example/",
      };
      const brand = (ui.config as { brand?: unknown }).brand;
      expect(brand).toEqual(expected);
      expect(Object.isFrozen(brand)).toBe(true);
      const { shell } = await shellOf(ui.router, "/");
      expect((shell.config as { brand?: unknown }).brand).toEqual(expected);
    });

    it("ends the page's <title> with the brand's name, escaped: \"<title> · <name>\"", async () => {
      const { html } = await shellOf(
        make({ brand: { name: "Acme & <Co>" } }).router,
        "/",
      );
      expect(titleOf(html)).toBe(`${title} · Acme &amp; &lt;Co&gt;`);
    });

    it("adds no stylesheet and leaves the CSP as it is (control: no brand)", async () => {
      const plain = await shellOf(make().router, "/");
      const branded = await shellOf(
        make({ brand: { name: "Acme", logo: "/logo.svg" } }).router,
        "/",
      );
      expect(branded.shell.styles).toEqual(plain.shell.styles);
      const csp = (response: Response) =>
        response.headers
          .get("content-security-policy")!
          .replace(/'nonce-[^']+'/, "'nonce-…'");
      expect(csp(branded.response)).toBe(csp(plain.response));
    });

    it("refuses a bad brand with its own ConfigError, in the kit's words", () => {
      for (const [brand, message] of [
        ["Acme", "brand must be { name, logo?, logoDark?, homeUrl? }"],
        [{ name: "Acme", colour: "#f00" }, "brand.colour is not an option"],
        [{}, "brand.name must be a non-empty string"],
        [{ name: "  " }, "brand.name must be a non-empty string"],
        [
          { name: "Acme", logo: "https://cdn.example/logo.svg" },
          "brand.logo must be a path on this origin or a data:image/svg+xml URL",
        ],
        [
          { name: "Acme", logoDark: "//cdn.example/logo.svg" },
          "brand.logoDark must be a path on this origin",
        ],
        [
          { name: "Acme", homeUrl: "javascript:alert(1)" },
          "brand.homeUrl must use http: or https:",
        ],
      ] as const) {
        expect(() => make({ brand })).toThrow(ConfigError);
        expect(() => make({ brand })).toThrow(message);
      }
    });
  });
}
