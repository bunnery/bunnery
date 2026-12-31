/**
 * The kit's one check of the `brand` option, which every UI's server
 * function, mount and embed and the idle timeout call: what it accepts,
 * what it hands on, and the words of each refusal (the same for every UI,
 * a mount's prefixed with its function's name).
 */
import { describe, expect, it } from "bun:test";
import {
  brandedTitle,
  isResolvedUiBrandOrNull,
  resolveBrand,
  resolveMountBrand,
} from "../../../lib/kit/browser/brand";
import { untyped } from "../../harness/untyped";

/** `resolveBrand` with a plain `Error`. */
const check = (value: unknown) =>
  untyped(resolveBrand)(value, (message: string) => new Error(message));

/** The message `check(value)` throws. */
function refusal(value: unknown): string {
  try {
    check(value);
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("accepted");
}

describe("resolveBrand", () => {
  it("is null when unset", () => {
    expect(check(undefined)).toBeNull();
    expect(check(null)).toBeNull();
  });

  it("fills every key, null for one not given, and freezes the result", () => {
    const brand = check({ name: "Acme" });
    expect(brand).toEqual({
      name: "Acme",
      logo: null,
      logoDark: null,
      homeUrl: null,
    });
    expect(Object.isFrozen(brand)).toBe(true);
  });

  it("takes a path on this origin or an SVG data: URL as a logo", () => {
    const svg = "data:image/svg+xml;base64,PHN2Zy8+";
    expect(check({ name: "A", logo: "/logo.svg", logoDark: svg })).toEqual({
      name: "A",
      logo: "/logo.svg",
      logoDark: svg,
      homeUrl: null,
    });
  });

  it("takes a path or an http(s) URL as homeUrl, the URL normalised", () => {
    expect(check({ name: "A", homeUrl: "/" })!.homeUrl).toBe("/");
    expect(check({ name: "A", homeUrl: "HTTPS://Acme.Example" })!.homeUrl).toBe(
      "https://acme.example/",
    );
  });

  it("refuses each mistake in its own words", () => {
    for (const [value, message] of [
      [[], "brand must be { name, logo?, logoDark?, homeUrl? }"],
      ["Acme", "brand must be { name, logo?, logoDark?, homeUrl? }"],
      [
        { name: "A", title: "B" },
        "brand.title is not an option: use name, logo, logoDark or homeUrl",
      ],
      [{ logo: "/a.svg" }, "brand.name must be a non-empty string"],
      [{ name: 3 }, "brand.name must be a non-empty string"],
      [
        { name: "A", logo: "https://cdn.example/a.png" },
        "brand.logo must be a path on this origin or a data:image/svg+xml URL (the pages' CSP allows images from nowhere else)",
      ],
      [
        { name: "A", logo: "data:image/png;base64,AAAA" },
        "brand.logo must be a path on this origin or a data:image/svg+xml URL (the pages' CSP allows images from nowhere else)",
      ],
      [
        { name: "A", logoDark: "/a b.svg" },
        "brand.logoDark must be a path on this origin or a data:image/svg+xml URL (the pages' CSP allows images from nowhere else)",
      ],
      [
        { name: "A", homeUrl: "//evil.example" },
        'brand.homeUrl must be a path on this origin starting with one "/", with no spaces or backslashes',
      ],
      [
        { name: "A", homeUrl: 42 },
        'brand.homeUrl must be a path on this origin starting with one "/", with no spaces or backslashes',
      ],
      [
        { name: "A", homeUrl: "home" },
        "brand.homeUrl must be a path or an http(s) URL",
      ],
      [
        { name: "A", homeUrl: "javascript:alert(1)" },
        "brand.homeUrl must use http: or https:",
      ],
      [
        { name: "A", homeUrl: "https://user:pw@acme.example" },
        "brand.homeUrl may not carry a user name or password",
      ],
    ] as const) {
      expect(refusal(value)).toBe(message);
    }
  });
});

describe("resolveMountBrand", () => {
  it("throws a TypeError naming the mount function", () => {
    expect(() => resolveMountBrand({ name: "" }, "mountJobsUi")).toThrow(
      new TypeError("mountJobsUi: brand.name must be a non-empty string"),
    );
    expect(resolveMountBrand(undefined, "mountJobsUi")).toBeNull();
  });
});

describe("isResolvedUiBrandOrNull", () => {
  it("accepts null and a resolved brand, and refuses anything else", () => {
    expect(isResolvedUiBrandOrNull(null)).toBe(true);
    expect(isResolvedUiBrandOrNull(check({ name: "A" }))).toBe(true);
    expect(isResolvedUiBrandOrNull({ name: "A" })).toBe(false);
    expect(isResolvedUiBrandOrNull("A")).toBe(false);
    expect(
      isResolvedUiBrandOrNull({
        name: "A",
        logo: 1,
        logoDark: null,
        homeUrl: null,
      }),
    ).toBe(false);
  });
});

describe("brandedTitle", () => {
  it("ends the title with the brand's name, or leaves it alone", () => {
    expect(brandedTitle("Jobs", check({ name: "Acme" }))).toBe("Jobs · Acme");
    expect(brandedTitle("Jobs", null)).toBe("Jobs");
    expect(brandedTitle("Jobs", undefined)).toBe("Jobs");
  });
});
