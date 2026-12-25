/**
 * A mount's messages from more than its options' objects, through the
 * kit's `mountUi`: an app's `i18n` (its locales, what its sources load for
 * the UI's keys, even loaded before the UI was shown, and its machine
 * translations of the keys a locale lacks, shown as they arrive), and
 * `messages` given as JSON text or a source function.
 */
import type { MountedUi } from "../../../lib/kit/browser/mount";
import type { TranslateRequest } from "@bunnery/i18n";
import { afterAll, afterEach, describe, expect, it, spyOn } from "bun:test";
import { createI18n, defineMessages as defineAppMessages } from "@bunnery/i18n";
import { fakeTranslator } from "@bunnery/i18n/testing";
import { act, setupDom, waitFor } from "./dom";

setupDom();

// React warns, through console.error, when a render that suspended on
// use() is replayed without calling it: messages that load within a few
// microtasks (a source function, an app's i18n) take that path.
const reactErrors: string[] = [];
const passError = console.error.bind(console);
const errorSpy = spyOn(console, "error").mockImplementation(
  (...args: unknown[]) => {
    reactErrors.push(args.map(String).join(" "));
    passError(...args);
  },
);
afterAll(() => errorSpy.mockRestore());
afterEach(() => {
  const misuse = reactErrors.filter((each) =>
    each.includes("conditional-use-of-use"),
  );
  reactErrors.length = 0;
  expect(misuse, "React's conditional use() warning").toEqual([]);
});

/** Loaded after the DOM exists. */
const { mountUi } = await import("../../../app/kit/mount");
const { defineMessages, useText } = await import("../../../app/kit/i18n");

const fixtureText = defineMessages("kit.fixture", { hello: "Hello {name}" });

/** The screen: one message. */
function Screen() {
  const t = useText(fixtureText);
  return <p data-testid="hello">{t("hello", { name: "Ada" })}</p>;
}

const mounted: MountedUi[] = [];
afterEach(() => {
  for (const ui of mounted.splice(0)) act(() => ui.unmount());
});

/** Mounts the fixture screen with `options`, in an awaited act (its language may suspend while it loads); its text and the UI. */
async function mount(options: Parameters<typeof mountUi>[0]["options"]) {
  const host = document.createElement("section");
  document.body.append(host);
  let ui: MountedUi | undefined;
  await act(async () => {
    ui = mountUi({
      ui: "fixture",
      element: host,
      basePath: "/fixture",
      options,
      render: () => ({ node: <Screen /> }),
    });
  });
  mounted.push(ui!);
  return {
    ui: ui!,
    text: () => host.querySelector('[data-testid="hello"]')?.textContent ?? "",
  };
}

const BONJOUR = { "kit.fixture.hello": "Bonjour {name}" };

describe("a mount with an app's i18n", () => {
  it("shows its messages for the UI's keys, in its locales", async () => {
    const i18n = createI18n({
      locales: ["en", "fr"],
      messages: { fr: BONJOUR },
    });
    const { text } = await mount({ i18n, locale: "fr" });
    await waitFor(() => expect(text()).toBe("Bonjour Ada"));
  });

  it("keeps what its source loaded for the UI's keys before the UI was shown", async () => {
    // The app's own keys: a UI's are unknown to it until the UI shows them.
    const APP = defineAppMessages("app", { title: "Shop" });
    const i18n = createI18n({
      catalogues: [APP],
      messages: {
        fr: async () => JSON.stringify({ "app.title": "Boutique", ...BONJOUR }),
      },
    });
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    try {
      i18n.forLocale("fr");
      await i18n.ready("fr");
    } finally {
      warn.mockRestore();
    }
    const { text } = await mount({ i18n, locale: "fr" });
    await waitFor(() => expect(text()).toBe("Bonjour Ada"));
  });

  it("machine-translates the UI's text the locale lacks, and shows it when it arrives", async () => {
    const requests: TranslateRequest[] = [];
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const i18n = createI18n({
      locales: ["en", "fr"],
      translate: fakeTranslator(async (request) => {
        requests.push(request);
        await gate;
        return `fr: ${request.enValue}`;
      }),
    });
    const { text } = await mount({ i18n, locale: "fr" });
    await waitFor(() => expect(text()).toBe("Hello Ada"));
    await waitFor(() => expect(requests).toHaveLength(1));
    expect(requests[0]).toMatchObject({
      lang: "fr",
      message: "kit.fixture.hello",
      enValue: "Hello {name}",
    });
    await act(async () => {
      release();
      await gate;
    });
    await waitFor(() => expect(text()).toBe("fr: Hello Ada"));
    expect(requests).toHaveLength(1);
  });

  it("asks nothing in English", async () => {
    const requests: TranslateRequest[] = [];
    const i18n = createI18n({
      translate: fakeTranslator((request) => {
        requests.push(request);
        return request.enValue;
      }),
    });
    const { text } = await mount({ i18n, locale: "en" });
    await waitFor(() => expect(text()).toBe("Hello Ada"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(requests).toEqual([]);
  });
});

describe("a mount's messages as JSON text or a source function", () => {
  it("reads JSON text as its object", async () => {
    const { text } = await mount({
      locale: "fr",
      messages: { fr: JSON.stringify(BONJOUR) },
    });
    await waitFor(() => expect(text()).toBe("Bonjour Ada"));
  });

  it("calls a source function the first time its locale is shown", async () => {
    const seen: string[] = [];
    const { text } = await mount({
      locale: "fr",
      messages: {
        fr: async (lang) => {
          seen.push(lang);
          return new Response(JSON.stringify(BONJOUR));
        },
      },
    });
    await waitFor(() => expect(text()).toBe("Bonjour Ada"));
    expect(seen).toEqual(["fr"]);
  });

  it("falls back, with one warning, when a source function fails", async () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    try {
      const { text } = await mount({
        locale: "fr",
        messages: {
          fr: async () => {
            throw new Error("offline");
          },
        },
      });
      await waitFor(() => expect(text()).toBe("Hello Ada"));
      expect(warn.mock.calls.map((call) => String(call[0]))).toContain(
        "@bunnery/ui: the host's fr messages did not load",
      );
    } finally {
      warn.mockRestore();
    }
  });
});

describe("a mount's options refused", () => {
  const i18n = createI18n({ locales: ["en", "fr"] });
  it.each([
    [{ i18n: {} }, "i18n must be an instance createI18n() made"],
    [
      { i18n, locales: ["en"] },
      "locales comes from i18n: give it to createI18n(), not beside i18n",
    ],
    [
      { i18n, fallbackLocale: "fr" },
      "fallbackLocale comes from i18n: give it to createI18n(), not beside i18n",
    ],
    [
      { i18n, messages: { fr: async () => BONJOUR } },
      'messages["fr"] is a function: with i18n, give source functions to createI18n()',
    ],
    [{ messages: { fr: "{ not json" } }, 'messages["fr"] is not JSON: '],
  ])("%p", (options, message) => {
    // Outside act(): mountUi refuses before it renders anything.
    expect(() =>
      mountUi({
        ui: "fixture",
        element: document.createElement("section"),
        basePath: "/fixture",
        options: options as never,
        render: () => ({ node: <Screen /> }),
      }),
    ).toThrow(`mounting the fixture UI: ${message}`);
  });
});
