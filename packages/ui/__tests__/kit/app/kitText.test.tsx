/**
 * The kit's own words come from its catalogues: a host's `messages` for the
 * locale shown replace them (the pager, the error view, the copy button,
 * the JSON editor, the idle popup and lock screen), plural forms and the
 * locale's numbers included, and the idle timeout's durations are written
 * from its messages. English is the default. The negative control renders
 * the same components outside the provider, where they stay English
 * whatever the host passes.
 */
import type { ReactNode } from "react";
import type { MountedUi } from "../../../lib/kit/browser/mount";
import { afterEach, describe, expect, it } from "bun:test";
import { act, cleanup, render, setupDom, waitFor } from "./dom";

setupDom();

/** Loaded after the DOM exists. */
const { mountUi } = await import("../../../app/kit/mount");
const { Pager } = await import("../../../app/kit/components/Pager");
const { ErrorView } = await import("../../../app/kit/components/ErrorView");
const { CopyButton } = await import("../../../app/kit/components/CopyButton");
const { JsonEditor } = await import("../../../app/kit/components/JsonEditor");
const { IdleWarning } = await import("../../../app/kit/idle/IdleWarning");
const { IdleLock } = await import("../../../app/kit/idle/IdleLock");

/** French for some of the kit's keys; the rest fall back to English. */
const FRENCH: Readonly<Record<string, string>> = {
  "kit.pager.next": "Suivant",
  "kit.pager.of": "{range} sur {total}",
  "kit.pager.rowsPerPage": "Lignes par page",
  "kit.error.retry": "Réessayer",
  "kit.error.title": "Une erreur est survenue",
  "kit.copy.copy": "Copier",
  "kit.jsonEditor.valid": "JSON valide",
  "kit.idle.warningTitle": "Toujours là ?",
  "kit.idle.staySignedIn": "Rester connecté",
  "kit.idle.minutes": "{count, plural, one {# minute} other {# minutes}}",
  "kit.idle.seconds": "{count, plural, one {# seconde} other {# secondes}}",
  "kit.idle.timeLeft": "Il reste {time}.",
  "kit.idle.lockTitle": "{app} est verrouillé",
  "kit.idle.triesLeft":
    "{count, plural, one {Non. Un dernier essai.} other {Non. Encore # essais.}}",
};

/** The kit's components, as a screen draws them. */
function Screen(): ReactNode {
  return (
    <main>
      <div data-testid="pager">
        <Pager
          offset={0}
          limit={20}
          total={12_345}
          onChange={() => {}}
        />
      </div>
      <div data-testid="error">
        <ErrorView
          error={new Error("boom")}
          onRetry={() => {}}
          isApiError={(_value): _value is never => false}
        />
      </div>
      <div data-testid="copy">
        <CopyButton text="x" />
      </div>
      <div data-testid="json">
        <JsonEditor
          value="{}"
          onChange={() => {}}
          aria-label="Body"
          placeholder='{ "name": "payroll" }'
        />
      </div>
      <div data-testid="lock">
        <IdleLock
          appName="Billing"
          unlockWith="password"
          attemptsLeft={3}
          unlocking={false}
          unreachable={false}
          signingOut={false}
          ownsPage={false}
          onUnlock={async () => {}}
          onSignOut={() => {}}
        />
      </div>
      <IdleWarning
        open
        secondsLeft={95}
        onExpire="logout"
        unreachable={false}
        confirming={false}
        signingOut={false}
        onStay={() => {}}
        onSignOut={() => {}}
      />
    </main>
  );
}

const mounted: MountedUi[] = [];
afterEach(() => {
  for (const ui of mounted.splice(0)) act(() => ui.unmount());
  cleanup();
  document.body.innerHTML = "";
});

/** Mounts {@link Screen} with `options`; `text(id)` reads a part. */
function mount(options: Parameters<typeof mountUi>[0]["options"] = {}) {
  const host = document.createElement("section");
  document.body.append(host);
  let ui: MountedUi | undefined;
  act(() => {
    ui = mountUi({
      ui: "fixture",
      element: host,
      basePath: "/fixture",
      options,
      render: () => ({ node: <Screen /> }),
    });
  });
  mounted.push(ui!);
  const root = host.querySelector<HTMLElement>("[data-bun-ui]")!;
  return {
    root,
    text: (id: string) =>
      root.querySelector(`[data-testid="${id}"]`)?.textContent ?? "",
  };
}

/** What the idle popup shows: its heading, its buttons and its spoken time. */
function warning(root: ParentNode) {
  const dialog = root.ownerDocument!.querySelector(
    '[data-testid="idle-warning"]',
  )!;
  return {
    title: dialog.querySelector("h2")!.textContent,
    buttons: [...dialog.querySelectorAll("button")].map((b) => b.textContent),
    spoken: dialog.querySelector(".visually-hidden")!.textContent,
  };
}

describe("the kit's words", () => {
  it("are English by default", async () => {
    const { root, text } = mount();
    await waitFor(() => expect(text("pager")).toContain("1–20 of 12,345"));
    expect(text("pager")).toContain("Rows per page");
    expect(text("pager")).toContain("Next");
    expect(text("error")).toContain("Retry");
    expect(text("copy")).toBe("Copy");
    expect(text("json")).toContain("Valid JSON");
    expect(text("lock")).toContain("Billing is locked");
    expect(text("lock")).toContain("That did not match. 3 tries left.");
    const shown = warning(root);
    expect(shown.title).toBe("This page is checking that you are still there");
    expect(shown.buttons).toContain("Stay signed in");
  });

  it("come from the host's messages for the locale shown, plurals and numbers included", async () => {
    const { root, text } = mount({ locale: "fr", messages: { fr: FRENCH } });
    const total = new Intl.NumberFormat("fr").format(12_345);
    await waitFor(() => expect(text("pager")).toContain(`1–20 sur ${total}`));
    expect(text("pager")).toContain("Lignes par page");
    expect(text("pager")).toContain("Suivant");
    // A key the host left out falls back to English.
    expect(text("pager")).toContain("Previous");
    expect(text("error")).toContain("Réessayer");
    expect(text("copy")).toBe("Copier");
    expect(text("json")).toContain("JSON valide");
    expect(text("lock")).toContain("Billing est verrouillé");
    expect(text("lock")).toContain("Non. Encore 3 essais.");
    const shown = warning(root);
    expect(shown.title).toBe("Toujours là ?");
    expect(shown.buttons).toContain("Rester connecté");
    // The countdown's words: 95 s is one minute and 35 seconds, in French.
    expect(shown.spoken).toBe("Il reste 1 minute 35 secondes.");
  });

  it("negative control: outside the provider they stay English whatever the host passes", () => {
    render(<Screen />);
    const page = document.body;
    expect(page.textContent).toContain("Rows per page");
    expect(page.textContent).toContain("Valid JSON");
    expect(page.textContent).not.toContain("Lignes par page");
    expect(warning(page).spoken).toBe("1 minute 35 seconds left.");
  });
});
