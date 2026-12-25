/**
 * The kit's language provider in the DOM, through the kit's `mountUi`: the
 * text and `lang`/`dir` on the mount root, a host's messages and fixed
 * locale, `localeSource`, `setLocale()` (the old text kept while the new
 * language loads, then one switch), a refused translation (one warning,
 * the next layer shown), `getText` outside React, the options' checks, and
 * a served page's stored choice and picker flag.
 */
import type { ReactNode } from "react";
import type { MountedUi } from "../../../lib/kit/browser/mount";
import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { act, cleanup, render, setupDom, waitFor } from "./dom";

setupDom();

/** Loaded after the DOM exists. */
const { mountUi } = await import("../../../app/kit/mount");
const { defineMessages, getText, I18nProvider, useFormat, useI18n, useText } =
  await import("../../../app/kit/i18n");

const fixtureText = defineMessages("kit.fixture", {
  hello: "Hello {name}",
  jobs: "{count, plural, one {# job} other {# jobs}}",
  help: "Read <link>the guide</link>",
});

/** The guide link of the rich message. */
function guideLink(children: ReactNode): ReactNode {
  return <a href="#guide">{children}</a>;
}

/** A screen as the UIs' screens are: text, rich text and a formatted number. */
function Screen(): ReactNode {
  const t = useText(fixtureText);
  const format = useFormat();
  const i18n = useI18n();
  return (
    <main>
      <p data-testid="hello">{t("hello", { name: "Ada" })}</p>
      <p data-testid="jobs">{t("jobs", { count: 3 })}</p>
      <p data-testid="help">{t.rich("help", { link: guideLink })}</p>
      <p data-testid="number">{format.number(1234.5)}</p>
      <p data-testid="choose">{String(i18n?.canChoose)}</p>
    </main>
  );
}

/** Everything a test mounted, unmounted after it. */
const mounted: MountedUi[] = [];
const restores: (() => void)[] = [];
afterEach(() => {
  for (const ui of mounted.splice(0)) act(() => ui.unmount());
  for (const restore of restores.splice(0).reverse()) restore();
  cleanup();
  document.body.innerHTML = "";
  localStorage.clear();
});

/** A deferred loader of one locale's built-in chunk. */
function deferredChunk(messages: Record<string, string>) {
  let release: () => void = () => {};
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  return {
    load: async () => {
      calls += 1;
      await ready;
      return { default: messages };
    },
    release: () => release(),
    calls: () => calls,
  };
}

/** Mounts the fixture screen with `options`. */
function mount(
  options: Parameters<typeof mountUi>[0]["options"] = {},
  locales?: Parameters<typeof mountUi>[0]["locales"],
): { ui: MountedUi; root: HTMLElement; text: (id: string) => string } {
  const host = document.createElement("section");
  document.body.append(host);
  let ui: MountedUi | undefined;
  act(() => {
    ui = mountUi({
      ui: "fixture",
      element: host,
      basePath: "/fixture",
      options,
      ...(locales === undefined ? {} : { locales }),
      render: () => ({ node: <Screen /> }),
    });
  });
  mounted.push(ui!);
  const root = host.querySelector<HTMLElement>("[data-bun-ui]")!;
  return {
    ui: ui!,
    root,
    text: (id) =>
      root.querySelector(`[data-testid="${id}"]`)?.textContent ?? "",
  };
}

describe("a mounted UI's language", () => {
  it("is English by default, with lang and dir on the mount root only", async () => {
    const { root, text } = mount();
    await waitFor(() => expect(text("hello")).toBe("Hello Ada"));
    expect(text("jobs")).toBe("3 jobs");
    expect(text("help")).toBe("Read the guide");
    expect(root.querySelector("a")?.getAttribute("href")).toBe("#guide");
    expect(text("number")).toBe("1,234.5");
    expect(root.lang).toBe("en");
    expect(root.dir).toBe("ltr");
    expect(document.documentElement.getAttribute("dir")).toBeNull();
    // A mount never shows the picker: its host owns the language.
    expect(text("choose")).toBe("false");
  });

  it("shows a host's messages in a fixed locale, falling back key by key", async () => {
    const { root, text } = mount({
      locale: "fr-CA",
      messages: { fr: { "kit.fixture.hello": "Bonjour {name}" } },
    });
    await waitFor(() => expect(text("hello")).toBe("Bonjour Ada"));
    expect(text("jobs")).toBe("3 jobs");
    expect(text("number")).toBe(new Intl.NumberFormat("fr-CA").format(1234.5));
    expect(root.lang).toBe("fr-CA");
  });

  it("follows localeSource for auto, matched against the offered locales", async () => {
    let hostLocale = "de-AT";
    const { ui, root, text } = mount({
      localeSource: () => hostLocale,
      messages: {
        de: { "kit.fixture.hello": "Hallo {name}" },
        ar: { "kit.fixture.hello": "مرحبا {name}" },
      },
    });
    await waitFor(() => expect(text("hello")).toBe("Hallo Ada"));
    expect(root.lang).toBe("de");
    hostLocale = "ar";
    act(() => ui.setLocale("auto"));
    await waitFor(() => expect(root.lang).toBe("ar"));
    expect(root.dir).toBe("rtl");
    // The value is isolated inside a right-to-left sentence.
    expect(text("hello")).toBe("مرحبا \u2068Ada\u2069");
  });

  it("setLocale loads the language first, keeping the old text, then switches at once", async () => {
    const chunk = deferredChunk({
      "kit.fixture.hello": "Witaj {name}",
      "kit.fixture.jobs":
        "{count, plural, one {# zadanie} few {# zadania} many {# zadań} other {# zadania}}",
    });
    const { ui, root, text } = mount({}, { pl: chunk.load });
    await waitFor(() => expect(text("hello")).toBe("Hello Ada"));
    // An awaited act: a transition that suspends inside a sync act is never retried.
    await act(async () => {
      ui.setLocale("pl");
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
    expect(chunk.calls()).toBe(1);
    expect(text("hello")).toBe("Hello Ada");
    expect(root.lang).toBe("en");
    await act(async () => {
      chunk.release();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    await waitFor(() => expect(text("hello")).toBe("Witaj Ada"));
    expect(text("jobs")).toBe("3 zadania");
    expect(root.lang).toBe("pl");
    // Back and forth: the loaded language is not loaded again.
    act(() => ui.setLocale("en"));
    await waitFor(() => expect(text("hello")).toBe("Hello Ada"));
    act(() => ui.setLocale("pl"));
    await waitFor(() => expect(text("hello")).toBe("Witaj Ada"));
    expect(chunk.calls()).toBe(1);
  });

  it.each([
    [false, 1],
    [true, 0],
  ])(
    "fades the switch, unless reduced motion is asked for (%p)",
    async (reduce, fades) => {
      const animate: unknown[][] = [];
      const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
      const savedAnimate = proto.animate;
      proto.animate = function (...args: unknown[]) {
        animate.push(args);
        return { cancel: () => {} };
      };
      const savedMatch = Object.getOwnPropertyDescriptor(window, "matchMedia");
      window.matchMedia = ((query: string) => ({
        matches: reduce && query.includes("reduce"),
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      })) as unknown as typeof window.matchMedia;
      restores.push(() => {
        proto.animate = savedAnimate;
        if (savedMatch === undefined) {
          Reflect.deleteProperty(window, "matchMedia");
        } else {
          Object.defineProperty(window, "matchMedia", savedMatch);
        }
      });
      const { ui, root, text } = mount({
        messages: { fr: { "kit.fixture.hello": "Bonjour {name}" } },
      });
      await waitFor(() => expect(text("hello")).toBe("Hello Ada"));
      expect(animate).toHaveLength(0);
      await act(async () => {
        ui.setLocale("fr");
        await new Promise((resolve) => setTimeout(resolve, 5));
      });
      await waitFor(() => expect(root.lang).toBe("fr"));
      expect(animate).toHaveLength(fades);
      if (fades > 0) {
        expect(animate[0]?.[1]).toMatchObject({ duration: 200 });
      }
    },
  );

  it("skips a translation whose arguments do not match, with one warning", async () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    restores.push(() => warn.mockRestore());
    const { text } = mount({
      locale: "fr",
      messages: { fr: { "kit.fixture.hello": "Bonjour {nom}" } },
    });
    await waitFor(() => expect(text("hello")).toBe("Hello Ada"));
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toBe(
      "@bunnery/ui: the fr message kit.fixture.hello is not used: it names {nom}, which the English message does not have",
    );
  });

  it("getText reads the language of the UI shown, English before any", async () => {
    const text = getText(fixtureText);
    expect(text("hello", { name: "Ada" })).toBe("Hello Ada");
    const mountedUi = mount({
      locale: "fr",
      messages: { fr: { "kit.fixture.hello": "Bonjour {name}" } },
    });
    await waitFor(() => expect(mountedUi.text("hello")).toBe("Bonjour Ada"));
    expect(text("hello", { name: "Ada" })).toBe("Bonjour Ada");
    act(() => mountedUi.ui.unmount());
    mounted.splice(mounted.indexOf(mountedUi.ui), 1);
    expect(text("hello", { name: "Ada" })).toBe("Hello Ada");
  });

  it.each([
    [
      { locale: "not a tag" },
      'mounting the fixture UI: locale must be "auto" or a BCP 47 language tag, not "not a tag"',
    ],
    [
      { locales: [] },
      "mounting the fixture UI: locales must be a non-empty array of language tags",
    ],
    [
      { messages: { fr: 42 } },
      'mounting the fixture UI: messages["fr"] must be an object of strings',
    ],
    [
      { localeSource: "fr" },
      "mounting the fixture UI: localeSource must be a function",
    ],
  ])("refuses %p at mount", (options, message) => {
    // Outside act(): mountUi refuses before it renders anything, and a
    // callback that throws inside act() leaves React's act queue open
    // (React 19.3), so a later render outside act() never runs.
    expect(() =>
      mountUi({
        ui: "fixture",
        element: document.createElement("section"),
        basePath: "/fixture",
        options: options as never,
        render: () => ({ node: <Screen /> }),
      }),
    ).toThrow(new TypeError(message));
  });

  it("setLocale refuses a value that is not a tag, and does nothing once unmounted", async () => {
    const { ui, root, text } = mount({
      messages: { fr: { "kit.fixture.hello": "Bonjour {name}" } },
    });
    await waitFor(() => expect(text("hello")).toBe("Hello Ada"));
    expect(() => ui.setLocale("??")).toThrow(
      new TypeError(
        'setLocale: "??" is neither "auto" nor a BCP 47 language tag',
      ),
    );
    act(() => ui.unmount());
    mounted.splice(0);
    expect(() => ui.setLocale("fr")).not.toThrow();
    expect(root.isConnected).toBe(false);
  });
});

describe("a served page's language", () => {
  const config = {
    option: "auto",
    locale: "en",
    dir: "ltr" as const,
    fallbackLocale: "en",
    locales: ["en", "fr"],
    messages: { fr: { "kit.fixture.hello": "Bonjour {name}" } },
    messagesPath: null,
  };

  it("offers the picker, and starts in the reader's stored choice over the server's", async () => {
    localStorage.setItem("fixture:locale", "fr");
    const view = render(
      <I18nProvider
        config={config}
        storageKey="fixture:locale"
      >
        <Screen />
      </I18nProvider>,
    );
    await waitFor(() =>
      expect(view.getByTestId("hello").textContent).toBe("Bonjour Ada"),
    );
    expect(view.getByTestId("choose").textContent).toBe("true");
    expect(document.documentElement.lang).toBe("fr");
    document.documentElement.removeAttribute("lang");
    document.documentElement.removeAttribute("dir");
  });

  it("offers no picker for a fixed locale or a single one", async () => {
    for (const fixed of [
      { ...config, option: "fr", locale: "fr" },
      { ...config, locales: ["en"] },
    ]) {
      const view = render(
        <I18nProvider
          config={fixed}
          storageKey="fixture:locale"
        >
          <Screen />
        </I18nProvider>,
      );
      await waitFor(() =>
        expect(view.getByTestId("choose").textContent).toBe("false"),
      );
      cleanup();
    }
    document.documentElement.removeAttribute("lang");
    document.documentElement.removeAttribute("dir");
  });

  it("outside any provider, a screen reads English", () => {
    const view = render(<Screen />);
    expect(view.getByTestId("hello").textContent).toBe("Hello Ada");
    expect(view.getByTestId("choose").textContent).toBe("undefined");
  });
});
