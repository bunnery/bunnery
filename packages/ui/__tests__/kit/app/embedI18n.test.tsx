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
import { afterEach, describe, expect, it } from "bun:test";
import { cleanup, render, setupDom, waitFor } from "./dom";

setupDom();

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
      'FixtureConsole: locale must be "auto" or a BCP 47 language tag',
    ],
    [
      { messages: { fr: "Bonjour" } },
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
