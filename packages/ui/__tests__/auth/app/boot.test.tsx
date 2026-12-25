/**
 * The sign-in pages' start and frame (`app/auth/boot.tsx`, `App.tsx`,
 * `frame/`): the inlined configuration is read and checked, the scheme and
 * language applied, the brand drawn above the card, a path that is not a
 * page answers the not-found page inside the frame, the host's messages
 * replace the pages' words, and a malformed configuration says so in the
 * page instead of leaving it blank.
 */
import type { BootResult } from "../../../app/auth/boot";
import { afterEach, describe, expect, it } from "bun:test";
import { act, page, setupDom, visit } from "./dom";
import { fixtureConfig, fixtureI18n, writeShell } from "./fixtures";

setupDom();

const { boot } = await import("../../../app/auth/boot");

let started: BootResult | null = null;
afterEach(async () => {
  await act(async () => started?.root.unmount());
  started = null;
  document.documentElement.removeAttribute("data-theme");
});

/** Boots over `config` at `path`. */
async function start(config: unknown, path = "/auth/nowhere") {
  visit(path);
  writeShell(config);
  await act(async () => {
    started = boot({ client: { fetch: async () => new Response("{}") } });
  });
}

describe("boot", () => {
  it("draws the not-found page in the card for a path that is no page, with the way to sign in", async () => {
    await start(fixtureConfig({ theme: "dark" }));
    expect(
      page().getByRole("heading", { level: 1, name: "Page not found" }),
    ).toBeTruthy();
    const link = page().getByRole("link", { name: "Go to sign in" });
    expect(link.getAttribute("href")).toBe("/auth/sign-in");
    expect(page().getByRole("main")).toBeTruthy();
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(document.title).toBe("Page not found");
  });

  it("draws the brand: its logo linked home, and the tab titled after it", async () => {
    await start(
      fixtureConfig({
        brand: {
          name: "Example App",
          logo: "/brand/logo.svg",
          logoDark: "/brand/logo-dark.svg",
          homeUrl: "/",
        },
      }),
    );
    const home = page().getByRole("link", { name: "Example App home page" });
    expect(home.getAttribute("href")).toBe("/");
    const logos = page().getAllByAltText("Example App");
    expect(logos.map((logo) => logo.getAttribute("data-scheme"))).toEqual([
      "light",
      "dark",
    ]);
    expect(document.title).toBe("Page not found · Example App");
  });

  it("shows the brand's name as text without a logo, unlinked without a home page", async () => {
    await start(
      fixtureConfig({
        brand: {
          name: "Example App",
          logo: null,
          logoDark: null,
          homeUrl: null,
        },
      }),
    );
    expect(page().getByText("Example App")).toBeTruthy();
    expect(page().queryByRole("link", { name: /Example App/ })).toBeNull();
  });

  it("uses the host's messages in place of the pages' words", async () => {
    await start(
      fixtureConfig({
        i18n: fixtureI18n({
          en: {
            "auth.frame.notFoundTitle": "Nothing here",
            "auth.frame.goToSignIn": "Back to sign in",
          },
        }),
      }),
    );
    expect(page().getByRole("heading", { name: "Nothing here" })).toBeTruthy();
    expect(page().getByRole("link", { name: "Back to sign in" })).toBeTruthy();
  });

  it("says in the page when the configuration is malformed (control: a description from another version)", async () => {
    visit("/auth/sign-in");
    const config = fixtureConfig();
    writeShell({
      ...config,
      description: { ...config.description, version: 2 },
    });
    expect(() => boot()).toThrow("another version of @bunnery/auth");
    expect(document.getElementById("root")!.textContent).toStartWith(
      "The sign-in pages could not start:",
    );
  });
});
