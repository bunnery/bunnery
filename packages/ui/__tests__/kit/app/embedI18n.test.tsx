/**
 * The host-React embed's language (`app/kit/embed.tsx`, under
 * `<JobsConsole>` and `<SecurityConsole>`, bunnery/bunnery#1225): the
 * same language options as a mount, checked the same way and named after
 * the component; the app inside the kit's `I18nProvider`, `lang` and `dir`
 * on the embed's root alone; a new `locale` prop doing what a mount's
 * `setLocale()` does; `localeSource` read through the latest props. The
 * negative control renders the same screen outside the provider, which
 * stays English whatever the host passes.
 */
import type { ReactNode } from "react";
import type { EmbedOptions } from "../../../app/kit/embed";
import { afterAll, afterEach, describe, expect, it, spyOn } from "bun:test";
import { createI18n } from "@bunnery/i18n";
import { fakeTranslator } from "@bunnery/i18n/testing";
import { act, cleanup, render, setupDom, waitFor } from "./dom";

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
const { EmbeddedUi } = await import("../../../app/kit/embed");
const { defineMessages, useText } = await import("../../../app/kit/i18n");

const fixtureText = defineMessages("kit.embedFixture", {
  hello: "Hello {name}",
});

/** A screen as the UIs' screens are. */
function Screen(): ReactNode {
  const t = useText(fixtureText);
  return <p data-testid="hello">{t("hello", { name: "Ada" })}</p>;
}

/** The fixture console, as `<JobsConsole>` binds the kit's embed. */
function FixtureConsole(props: EmbedOptions): ReactNode {
  return (
    <EmbeddedUi
      ui="fixture"
      name="FixtureConsole"
      basePath="/fixture"
      options={props}
      render={() => ({ node: <Screen /> })}
    />
  );
}

/** A host page: its own content, and the console. */
function Host(props: EmbedOptions): ReactNode {
  return (
    <section data-testid="host">
      <FixtureConsole {...props} />
    </section>
  );
}

const FR = { fr: { "kit.embedFixture.hello": "Bonjour {name}" } };

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  localStorage.clear();
});

/** The embed's root and its text. */
function rootOf(container: HTMLElement): {
  root: HTMLElement;
  text: () => string;
} {
  const root = container.querySelector<HTMLElement>('[data-bun-ui="fixture"]')!;
  return {
    root,
    text: () => root.querySelector('[data-testid="hello"]')?.textContent ?? "",
  };
}

describe("an embedded UI's language", () => {
  it("is English by default, with lang and dir on the embed's root only", async () => {
    const { container } = render(<Host />);
    const { root, text } = rootOf(container);
    await waitFor(() => expect(text()).toBe("Hello Ada"));
    expect(root.lang).toBe("en");
    expect(root.dir).toBe("ltr");
    expect(document.documentElement.getAttribute("dir")).toBeNull();
  });

  it("shows a host's messages in a fixed locale", async () => {
    const { container } = render(
      <Host
        locale="fr-CA"
        messages={FR}
      />,
    );
    const { root, text } = rootOf(container);
    await waitFor(() => expect(text()).toBe("Bonjour Ada"));
    expect(root.lang).toBe("fr-CA");
  });

  it("negative control: outside the provider, the same screen stays English", async () => {
    const { container } = render(<Screen />);
    await waitFor(() => expect(container.textContent).toBe("Hello Ada"));
  });

  it("a new locale prop switches the language, as setLocale does", async () => {
    const { container, rerender } = render(<Host messages={FR} />);
    const { root, text } = rootOf(container);
    await waitFor(() => expect(text()).toBe("Hello Ada"));
    rerender(
      <Host
        messages={FR}
        locale="fr"
      />,
    );
    await waitFor(() => expect(text()).toBe("Bonjour Ada"));
    expect(root.lang).toBe("fr");
    rerender(
      <Host
        messages={FR}
        locale="en"
      />,
    );
    await waitFor(() => expect(text()).toBe("Hello Ada"));
  });

  it("follows localeSource for auto, read through the latest props", async () => {
    let calls = 0;
    const { container } = render(
      <Host
        messages={FR}
        localeSource={() => {
          calls += 1;
          return "fr";
        }}
      />,
    );
    const { text } = rootOf(container);
    await waitFor(() => expect(text()).toBe("Bonjour Ada"));
    expect(calls).toBeGreaterThan(0);
  });

  it.each([
    [
      { locale: "not a tag" },
      'FixtureConsole: locale must be "auto" or a BCP 47 language tag, not "not a tag"',
    ],
    [
      { messages: { fr: 42 } },
      'FixtureConsole: messages["fr"] must be an object of strings',
    ],
    [{ localeSource: "fr" }, "FixtureConsole: localeSource must be a function"],
  ])("refuses %p when it first renders", (options, message) => {
    const quiet = console.error;
    console.error = () => {};
    try {
      expect(() => render(<Host {...(options as EmbedOptions)} />)).toThrow(
        new TypeError(message),
      );
    } finally {
      console.error = quiet;
    }
  });
});

describe("an embedded UI given an app's i18n or a source function", () => {
  it("shows the app's messages for its keys, and machine-translates the rest", async () => {
    const i18n = createI18n({
      locales: ["en", "fr", "de"],
      messages: { fr: FR.fr },
      translate: fakeTranslator(),
    });
    let container: HTMLElement | undefined;
    await act(async () => {
      container = render(
        <Host
          i18n={i18n}
          locale="fr"
        />,
      ).container;
    });
    const french = rootOf(container!);
    await waitFor(() => expect(french.text()).toBe("Bonjour Ada"));
    cleanup();
    await act(async () => {
      container = render(
        <Host
          i18n={i18n}
          locale="de"
        />,
      ).container;
    });
    const german = rootOf(container!);
    await waitFor(() => expect(german.text()).toBe("de: Hello Ada"));
  });

  it("calls a source function for its locale", async () => {
    let container: HTMLElement | undefined;
    await act(async () => {
      container = render(
        <Host
          locale="fr"
          messages={{ fr: async () => JSON.stringify(FR.fr) }}
        />,
      ).container;
    });
    const { text } = rootOf(container!);
    await waitFor(() => expect(text()).toBe("Bonjour Ada"));
  });
});
