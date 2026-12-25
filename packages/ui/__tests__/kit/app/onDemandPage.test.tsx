/**
 * A served page whose server machine-translates on request (its config's
 * `onDemand`), through the kit's `I18nProvider`: the keys a screen shows
 * with no text are posted to `<messagesPath>/<locale>/wanted` once the
 * rendering pauses, one request per screen, never a key twice; their
 * translations replace the English where it stood, with nothing animated;
 * nothing is posted when the config already has every key (a page loaded
 * again after they arrived), in English, or without `onDemand`.
 */
import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { act, cleanup, render, setupDom, waitFor } from "./dom";

setupDom();

/** Loaded after the DOM exists. */
const { defineMessages, I18nProvider, useText } =
  await import("../../../app/kit/i18n");
const { WANTED_DELAY_MS } = await import("../../../app/kit/i18n/wanted");

const fixtureText = defineMessages("kit.fixture", {
  title: "Queues",
  hello: "Hello {name}",
  other: "Workers",
});

/** The first screen: two messages. */
function First(): ReactNode {
  const t = useText(fixtureText);
  return (
    <main>
      <h1 data-testid="title">{t("title")}</h1>
      <p data-testid="hello">{t("hello", { name: "Ada" })}</p>
    </main>
  );
}

/** A screen whose second part renders a moment after its first, as a lazy part does. */
function Staggered(): ReactNode {
  const t = useText(fixtureText);
  const [later, setLater] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLater(true), 30);
    return () => clearTimeout(timer);
  }, []);
  return (
    <main>
      <h1 data-testid="title">{t("title")}</h1>
      {later ? <p data-testid="other">{t("other")}</p> : null}
    </main>
  );
}

/** The second screen: one message of the first's, one of its own. */
function Second(): ReactNode {
  const t = useText(fixtureText);
  return (
    <main>
      <h1 data-testid="title">{t("title")}</h1>
      <p data-testid="other">{t("other")}</p>
    </main>
  );
}

/** A served page's language config in German, its server translating on request. */
function germanConfig(
  messages: Record<string, Record<string, string>> = {},
  onDemand: { csrfHeader: string | null } | null = {
    csrfHeader: "x-test-csrf",
  },
) {
  return {
    option: "auto",
    locale: "de",
    dir: "ltr" as const,
    fallbackLocale: "en",
    locales: ["en", "de"],
    messages,
    messagesPath: "/fixture/i18n",
    onDemand,
  };
}

/** Every request the page sent, and the server's fake answer. */
const posted: { url: string; init: RequestInit; keys: string[] }[] = [];
/** The keys the fake server has no translation for. */
const untranslated = new Set<string>();
let restoreFetch: () => void = () => {};
beforeEach(() => {
  posted.length = 0;
  untranslated.clear();
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    // The page passes its URL as a string.
    const url = input;
    // The page's own messages of a language (`<messagesPath>/<locale>.json`).
    if (init?.method !== "POST") {
      return new Response("{}", {
        headers: { "content-type": "application/json" },
      });
    }
    const keys = (JSON.parse(init.body as string) as { keys: string[] }).keys;
    posted.push({ url, init, keys });
    const messages = Object.fromEntries(
      keys
        .filter((key) => !untranslated.has(key))
        .map((key) => [key, `DE ${key.split(".").at(-1)}`]),
    );
    return new Response(JSON.stringify({ messages }), {
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  restoreFetch = () => {
    globalThis.fetch = original;
  };
});
afterEach(() => {
  cleanup();
  restoreFetch();
  document.documentElement.removeAttribute("lang");
  document.documentElement.removeAttribute("dir");
});

/** Renders `node` in an awaited act: its language loads before the first render. */
async function show(node: ReactNode) {
  let view: ReturnType<typeof render> | undefined;
  await act(async () => {
    view = render(node);
  });
  return view!;
}

/** Waits longer than the page's delay, outside fake time. */
const pause = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, WANTED_DELAY_MS * 3));

describe("a served page translating on request", () => {
  it("shows the English first, posts the screen's keys once, and swaps their translations in", async () => {
    const view = await show(
      <I18nProvider config={germanConfig()}>
        <First />
      </I18nProvider>,
    );
    expect(view.getByTestId("title").textContent).toBe("Queues");
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]!.url).toBe("/fixture/i18n/de/wanted");
    expect(posted[0]!.init.method).toBe("POST");
    expect(posted[0]!.init.headers).toMatchObject({
      "content-type": "application/json",
      "x-test-csrf": "1",
    });
    expect(posted[0]!.keys.sort()).toEqual([
      "kit.fixture.hello",
      "kit.fixture.title",
    ]);
    await waitFor(() =>
      expect(view.getByTestId("title").textContent).toBe("DE title"),
    );
    expect(view.getByTestId("hello").textContent).toBe("DE hello");
    await pause();
    expect(posted).toHaveLength(1);
  });

  it("posts once per screen, and never a key it posted before", async () => {
    let goTo: (screen: "first" | "second") => void = () => {};
    function Switch(): ReactNode {
      const [screen, setScreen] = useState<"first" | "second">("first");
      goTo = setScreen;
      return screen === "first" ? <First /> : <Second />;
    }
    // The title gets no translation: it is still not sent again.
    untranslated.add("kit.fixture.title");
    const view = await show(
      <I18nProvider config={germanConfig()}>
        <Switch />
      </I18nProvider>,
    );
    await waitFor(() => expect(posted).toHaveLength(1));
    await waitFor(() =>
      expect(view.getByTestId("hello").textContent).toBe("DE hello"),
    );
    expect(view.getByTestId("title").textContent).toBe("Queues");
    await act(async () => goTo("second"));
    await waitFor(() => expect(posted).toHaveLength(2));
    expect(posted[1]!.keys).toEqual(["kit.fixture.other"]);
    await waitFor(() =>
      expect(view.getByTestId("other").textContent).toBe("DE other"),
    );
    await act(async () => goTo("first"));
    await pause();
    expect(posted).toHaveLength(2);
  });

  it("posts one request for a screen whose parts render a moment apart", async () => {
    const view = await show(
      <I18nProvider config={germanConfig()}>
        <Staggered />
      </I18nProvider>,
    );
    await waitFor(() =>
      expect(view.getByTestId("other").textContent).toBe("DE other"),
    );
    await pause();
    expect(posted.map((each) => each.keys.sort())).toEqual([
      ["kit.fixture.other", "kit.fixture.title"],
    ]);
  });

  it("animates nothing as the translations arrive", async () => {
    const animate = spyOn(HTMLElement.prototype, "animate");
    try {
      const view = await show(
        <I18nProvider config={germanConfig()}>
          <First />
        </I18nProvider>,
      );
      await waitFor(() =>
        expect(view.getByTestId("title").textContent).toBe("DE title"),
      );
      expect(animate).not.toHaveBeenCalled();
    } finally {
      animate.mockRestore();
    }
  });

  it("posts nothing when the config has every key: a page loaded again after they arrived", async () => {
    const view = await show(
      <I18nProvider
        config={germanConfig({
          de: {
            "kit.fixture.title": "Warteschlangen",
            "kit.fixture.hello": "Hallo {name}",
          },
        })}
      >
        <First />
      </I18nProvider>,
    );
    expect(view.getByTestId("title").textContent).toBe("Warteschlangen");
    await pause();
    expect(posted).toEqual([]);
  });

  it("posts nothing in English, or without onDemand", async () => {
    await show(
      <I18nProvider config={{ ...germanConfig(), locale: "en", option: "en" }}>
        <First />
      </I18nProvider>,
    );
    await pause();
    cleanup();
    await show(
      <I18nProvider config={germanConfig({}, null)}>
        <First />
      </I18nProvider>,
    );
    await pause();
    expect(posted).toEqual([]);
  });

  it("sends no CSRF header when the UI has none", async () => {
    await show(
      <I18nProvider config={germanConfig({}, { csrfHeader: null })}>
        <First />
      </I18nProvider>,
    );
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(Object.keys(posted[0]!.init.headers as object).sort()).toEqual([
      "accept",
      "content-type",
    ]);
  });

  it("posts nothing once the page is gone", async () => {
    await show(
      <I18nProvider config={germanConfig()}>
        <First />
      </I18nProvider>,
    );
    // Gone before the delay ends.
    await new Promise((resolve) => setTimeout(resolve, 20));
    cleanup();
    await pause();
    expect(posted).toEqual([]);
  });
});
