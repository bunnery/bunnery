/**
 * The served-page options every served UI takes, `imageSources` and
 * `stylesheet`: checked by the kit's one function each, then the page's CSP
 * lets images load from the listed origins (and a `brand.logo` sit on one),
 * and the shell links the stylesheet after the UI's own. Unset, the page is
 * exactly what it was. The list of UIs is the rule's check: a new UI goes in
 * it.
 */
import { ConfigError as CommonConfigError } from "@bunnery/common";
import { ConfigError as JobsConfigError } from "@bunnery/jobs";
import { describe, expect, it } from "bun:test";
import { cspHeader } from "../../../lib/docs/hosted";
import {
  resolveImageSources,
  resolveStylesheet,
} from "../../../lib/kit/served";
import {
  fetchShell as fetchDocsShell,
  fixtureDocsUi,
} from "../../docs/server/helpers";
import {
  fetchSecurityShell,
  fixtureSecurityUi,
} from "../../security/server/helpers";
import { fetchShell, fixtureUi, parseCsp } from "../../jobs/server/helpers";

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
] as const;

/** `fail` building a plain `Error`. */
const fail = (message: string) => new Error(message);

/** The `img-src` sources of a response's CSP. */
const imgSrc = (response: Response) =>
  parseCsp(response.headers.get("content-security-policy")).get("img-src");

/** The hrefs of the page's stylesheet links, in order. */
const stylesheets = (html: string) =>
  [...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map(
    (match) => match[1],
  );

describe("resolveImageSources", () => {
  it("is none when unset, and each origin once, in order", () => {
    expect(resolveImageSources(undefined, fail)).toEqual([]);
    expect(
      resolveImageSources(
        [
          "https://cdn.example.com/",
          "http://img.example.org:8080",
          "https://cdn.example.com",
        ],
        fail,
      ),
    ).toEqual(["https://cdn.example.com", "http://img.example.org:8080"]);
  });

  it("refuses what is not a list of http(s) origins, in its own words", () => {
    expect(() =>
      resolveImageSources("https://cdn.example.com" as never, fail),
    ).toThrow(
      'imageSources must be an array of origins, such as ["https://cdn.example.com"]',
    );
    for (const bad of [
      "https://cdn.example.com/logos",
      "https://cdn.example.com/?v=1",
      "https://cdn.example.com?",
      "https://cdn.example.com/#top",
      "https://user:pass@cdn.example.com",
      "ftp://cdn.example.com",
      "cdn.example.com",
      "*",
      "'unsafe-inline'",
      42,
    ]) {
      expect(
        () =>
          resolveImageSources(["https://ok.example.com", bad as never], fail),
        String(bad),
      ).toThrow(
        'imageSources[1] must be an http(s) origin with no path, such as "https://cdn.example.com"',
      );
    }
  });
});

describe("resolveStylesheet", () => {
  it("is null when unset, and a path on this origin as given", () => {
    expect(resolveStylesheet(undefined, fail)).toBeNull();
    expect(resolveStylesheet("/brand.css?v=2", fail)).toBe("/brand.css?v=2");
  });

  it("refuses anything but a path on this origin", () => {
    for (const bad of [
      "brand.css",
      "//cdn.example.com/brand.css",
      "https://cdn.example.com/brand.css",
      "/my brand.css",
      "/a\\b.css",
      "",
      3,
    ]) {
      expect(() => resolveStylesheet(bad as never, fail), String(bad)).toThrow(
        'stylesheet must be a path on this origin starting with one "/", with no spaces or backslashes',
      );
    }
  });
});

describe("cspHeader (the public one)", () => {
  it("keeps img-src to this origin and data: URLs", () => {
    expect(cspHeader({ nonce: "n" })).toContain("img-src 'self' data:;");
  });
});

for (const [name, make, shellOf, ConfigError] of UIS) {
  describe(`${name} imageSources and stylesheet`, () => {
    it("leave the page as it was when unset (the control)", async () => {
      const { response, html } = await shellOf(make().router, "/");
      expect(imgSrc(response)).toEqual(["'self'", "data:"]);
      expect(stylesheets(html).every((href) => href !== "/brand.css")).toBe(
        true,
      );
    });

    it("add the origins to img-src, and link the stylesheet after the UI's own", async () => {
      const plain = await shellOf(make().router, "/");
      const { response, html } = await shellOf(
        make({
          imageSources: ["https://cdn.example.com/"],
          stylesheet: "/brand.css",
        }).router,
        "/",
      );
      expect(imgSrc(response)).toEqual([
        "'self'",
        "data:",
        "https://cdn.example.com",
      ]);
      const own = stylesheets(plain.html);
      expect(own.length).toBeGreaterThan(0);
      expect(stylesheets(html)).toEqual([...own, "/brand.css"]);
      // Every other directive is unchanged.
      const rest = (r: Response) => {
        const csp = parseCsp(r.headers.get("content-security-policy"));
        csp.delete("img-src");
        csp.delete("script-src");
        return [...csp];
      };
      expect(rest(response)).toEqual(rest(plain.response));
    });

    it("let a brand logo sit on a listed origin, and only there", () => {
      const ui = make({
        imageSources: ["https://cdn.example.com"],
        brand: { name: "Acme", logo: "https://cdn.example.com/acme.svg" },
      });
      expect((ui.config as { brand: { logo: string } }).brand.logo).toBe(
        "https://cdn.example.com/acme.svg",
      );
      expect(() =>
        make({
          imageSources: ["https://cdn.example.com"],
          brand: { name: "Acme", logo: "https://elsewhere.example/acme.svg" },
        }),
      ).toThrow(
        "brand.logo must be a path on this origin, a data:image/svg+xml URL, or a URL on one of imageSources (https://cdn.example.com): the page's CSP allows images from nowhere else",
      );
      // Without imageSources, the logo rule's words are as before.
      expect(() =>
        make({
          brand: { name: "Acme", logo: "https://cdn.example.com/acme.svg" },
        }),
      ).toThrow(
        "brand.logo must be a path on this origin or a data:image/svg+xml URL (the pages' CSP allows images from nowhere else)",
      );
    });

    it("refuse a bad value with the UI's own ConfigError", () => {
      expect(() =>
        make({ imageSources: ["https://cdn.example.com/x"] }),
      ).toThrow(ConfigError);
      expect(() =>
        make({ stylesheet: "https://cdn.example.com/x.css" }),
      ).toThrow(ConfigError);
    });
  });
}
