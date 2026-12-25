/**
 * `machineTranslation` on a mount, through the kit's `mountUi` with an
 * app's `i18n`: `"ahead"` asks for the UI's whole English the first time a
 * locale is shown, `"off"` asks for nothing (what the app's sources load is
 * still shown), and the option is refused without an `i18n` that has a
 * translator. `"on-demand"`, the default, is `i18nSource.test.tsx`'s.
 */
import type { MountedUi } from "../../../lib/kit/browser/mount";
import type { TranslateRequest } from "@bunnery/i18n";
import { afterEach, describe, expect, it } from "bun:test";
import { createI18n } from "@bunnery/i18n";
import { fakeTranslator } from "@bunnery/i18n/testing";
import { act, setupDom, waitFor } from "./dom";

setupDom();

/** Loaded after the DOM exists. */
const { mountUi } = await import("../../../app/kit/mount");
const { defineMessages, useText } = await import("../../../app/kit/i18n");

const fixtureText = defineMessages("kit.fixture", { hello: "Hello {name}" });

/** The UI's whole English: the screen's message and two it does not show. */
const ENGLISH = {
  "kit.fixture.hello": "Hello {name}",
  "kit.fixture.other": "Workers",
  "kit.fixture.third": "Queues",
};

/** The screen: one message. */
function Screen() {
  const t = useText(fixtureText);
  return <p data-testid="hello">{t("hello", { name: "Ada" })}</p>;
}

const mounted: MountedUi[] = [];
afterEach(() => {
  for (const ui of mounted.splice(0)) act(() => ui.unmount());
});

/** Mounts the fixture screen with `options` and the UI's English; its text. */
async function mount(
  options: Parameters<typeof mountUi>[0]["options"],
  locales?: Parameters<typeof mountUi>[0]["locales"],
) {
  const host = document.createElement("section");
  document.body.append(host);
  let ui: MountedUi | undefined;
  let englishLoads = 0;
  await act(async () => {
    ui = mountUi({
      ui: "fixture",
      element: host,
      basePath: "/fixture",
      options,
      locales,
      english: async () => {
        englishLoads += 1;
        return { default: ENGLISH };
      },
      render: () => ({ node: <Screen /> }),
    });
  });
  mounted.push(ui!);
  return {
    ui: ui!,
    text: () => host.querySelector('[data-testid="hello"]')?.textContent ?? "",
    englishLoads: () => englishLoads,
  };
}

/** An app's i18n in French whose translator records every request. */
function translating(
  messages?: NonNullable<Parameters<typeof createI18n>[0]>["messages"],
) {
  const requests: TranslateRequest[] = [];
  const i18n = createI18n({
    locales: ["en", "fr"],
    messages,
    translate: fakeTranslator((request) => {
      requests.push(request);
      return `fr: ${request.enValue}`;
    }),
  });
  return { i18n, requests };
}

/** Resolves after `ms`. */
const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

describe('a mount with machineTranslation "ahead"', () => {
  it("asks for the UI's whole English the first time a locale is shown, once each", async () => {
    const { i18n, requests } = translating();
    const { text, englishLoads } = await mount({
      i18n,
      locale: "fr",
      machineTranslation: "ahead",
    });
    await waitFor(() => expect(requests).toHaveLength(3));
    expect(requests.map((each) => each.message).sort()).toEqual(
      Object.keys(ENGLISH).sort(),
    );
    await waitFor(() => expect(text()).toBe("fr: Hello Ada"));
    expect(englishLoads()).toBe(1);
    await sleep(80);
    expect(requests).toHaveLength(3);
  });

  it("asks nothing in English, nor for a language the UI has built in", async () => {
    const { i18n, requests } = translating();
    await mount({ i18n, locale: "en", machineTranslation: "ahead" });
    await mount(
      { i18n, locale: "fr", machineTranslation: "ahead" },
      {
        fr: async () => ({
          default: { "kit.fixture.hello": "Bonjour {name}" },
        }),
      },
    );
    await sleep(120);
    expect(requests).toEqual([]);
  });

  it("asks nothing for a key the host's messages give", async () => {
    const { i18n, requests } = translating();
    await mount({
      i18n,
      locale: "fr",
      machineTranslation: "ahead",
      messages: { fr: { "kit.fixture.other": "Travailleurs" } },
    });
    await waitFor(() => expect(requests).toHaveLength(2));
    await sleep(80);
    expect(requests.map((each) => each.message).sort()).toEqual([
      "kit.fixture.hello",
      "kit.fixture.third",
    ]);
  });
});

describe('a mount with machineTranslation "off"', () => {
  it("asks for nothing, and still shows what the app's sources load", async () => {
    const { i18n, requests } = translating({
      fr: async () => ({ "kit.fixture.hello": "Salut {name}" }),
    });
    const { text, englishLoads } = await mount({
      i18n,
      locale: "fr",
      machineTranslation: "off",
    });
    await waitFor(() => expect(text()).toBe("Salut Ada"));
    const bare = translating();
    const other = await mount({
      i18n: bare.i18n,
      locale: "fr",
      machineTranslation: "off",
    });
    await sleep(120);
    expect(other.text()).toBe("Hello Ada");
    expect(requests).toEqual([]);
    expect(bare.requests).toEqual([]);
    expect(englishLoads()).toBe(0);
  });
});

describe("the option on a mount, refused", () => {
  it.each([
    [
      { machineTranslation: "later" },
      'machineTranslation must be "on-demand", "ahead" or "off"',
    ],
    [
      { machineTranslation: "ahead" },
      "machineTranslation needs i18n with a translator",
    ],
    [
      {
        i18n: createI18n({ locales: ["en", "fr"] }),
        machineTranslation: "off",
      },
      "machineTranslation needs i18n with a translator",
    ],
  ])("%p", async (options, message) => {
    const host = document.createElement("section");
    document.body.append(host);
    expect(() =>
      mountUi({
        ui: "fixture",
        element: host,
        basePath: "/fixture",
        options: options as never,
        render: () => ({ node: <Screen /> }),
      }),
    ).toThrow(`mounting the fixture UI: ${message}`);
    expect(host.children).toHaveLength(0);
  });
});
