/**
 * `@bunnery/ui/idle/mount`: @bunnery/security's idle timeout over a host's
 * own page (bunnery/bunnery#1219). The kit's {@link IdleGuard} with the
 * host's app root as its stage, over the control plane's session routes
 * ({@link controlPlaneSessionCalls}), in a root of its own
 * (`<div data-bun-ui="idle">`) that `mount.css` is scoped to. Bundled on its
 * own, React included; nothing runs at load. Its types are
 * `lib/idle/mount.ts`'s.
 */
import "../kit/styles/tokens.css";
import "../kit/styles/base.css";
import "../kit/components/components.css";
import "../kit/idle/idle.css";
import type { Root } from "react-dom/client";
import type { IdleMountOptions, IdleTimeout } from "../../lib/idle/mount.ts";
import type { MountElement } from "../../lib/kit/browser/mount.ts";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { UiRootContext } from "../kit/frame";
import { createLocaleController } from "../kit/i18n/context";
import { I18nProvider } from "../kit/i18n/provider";
import { checkLocaleChange } from "../kit/mount";
import { IdleMount } from "./IdleMount";
import { LOCALE_LOADERS } from "./locales.gen";
import { checkIdleOptions, createIdleRoot, createIdleSession } from "./session";

/** Whether `value` is a DOM element of a document. */
function isElement(
  value: MountElement | undefined,
): value is MountElement & HTMLElement {
  return typeof Element !== "undefined" && value instanceof Element;
}

/** See `lib/idle/mount.ts`. */
export function mountIdleTimeout(
  stage: MountElement,
  options: IdleMountOptions,
): IdleTimeout {
  if (!isElement(stage)) {
    throw new TypeError(
      "mountIdleTimeout needs the host app's root element as its stage",
    );
  }
  const { idleText, brand, language } = checkIdleOptions(
    "mountIdleTimeout",
    options,
  );
  const container = options.container ?? stage.ownerDocument.body;
  if (!isElement(container)) {
    throw new TypeError("mountIdleTimeout: container must be an element");
  }
  if (container === stage || stage.contains(container)) {
    throw new TypeError(
      "mountIdleTimeout: container must not be the stage or inside it, which leaves the page while it is covered",
    );
  }

  const root = createIdleRoot(
    container,
    options.theme ?? "inherit",
    options.themeSource,
    "mountIdleTimeout",
  );
  const session = createIdleSession(options);
  const localeController = createLocaleController();
  const unwatch = session.watchOut((out) => options.onCoveredChange?.(out));

  const reactRoot: Root = createRoot(root.element);
  reactRoot.render(
    <StrictMode>
      <UiRootContext value={root.element}>
        <I18nProvider
          config={language}
          builtIn={LOCALE_LOADERS}
          localeSource={options.localeSource}
          controller={localeController}
        >
          <IdleMount
            session={session}
            idleText={idleText}
            brand={brand}
            stage={stage}
            {...(options.appName === undefined
              ? {}
              : { appName: options.appName })}
            {...(options.who === undefined ? {} : { who: options.who })}
            {...(options.hideQuery === undefined
              ? {}
              : { hideQuery: options.hideQuery })}
            {...(options.onSignIn === undefined
              ? {}
              : { onSignIn: options.onSignIn })}
          />
        </I18nProvider>
      </UiRootContext>
    </StrictMode>,
  );

  const { tracker } = session;
  let mounted = true;
  return {
    report: (kind) => {
      if (mounted) tracker.report(kind);
    },
    refused: (reason) => {
      if (mounted) tracker.refused(reason);
    },
    signOut: () => {
      if (mounted) tracker.signOut();
    },
    covered: session.isOut,
    setTheme: (next) => {
      if (mounted) root.setTheme(next);
    },
    setLocale: (next) => {
      checkLocaleChange("setLocale", next);
      if (mounted) localeController.set(next);
    },
    unmount: () => {
      if (!mounted) return;
      mounted = false;
      unwatch();
      // Unmounting the guard stops the tracker and puts the stage back.
      reactRoot.unmount();
      root.remove();
    },
  };
}
