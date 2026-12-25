/**
 * `@bunnery/ui/idle/embed`'s component (bunnery/bunnery#1219): the idle
 * timeout over a host's own React app, rendered by the host's React. The
 * same core as the mount (`session.ts`, {@link IdleMount}): the host's
 * children render in the guard's own stage, inside the host's tree, and
 * the screens in a portal to a scoped `<div data-bun-ui="idle">`, so
 * `mount.css` styles them and none of it reaches the host's page. No
 * stylesheet is imported here: the host links `mount.css`.
 */
import type { IdleTimeoutProps } from "../../lib/idle/embed.ts";
import type { IdleRoot } from "./session";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { UiRootContext } from "../kit/frame";
import { createLocaleController } from "../kit/i18n/context";
import { I18nProvider } from "../kit/i18n/provider";
import { checkLocaleChange } from "../kit/mount";
import { IdleTimeoutContext } from "./context";
import { IdleMount } from "./IdleMount";
import { LOCALE_LOADERS } from "./locales.gen";
import { checkIdleOptions, createIdleRoot, createIdleSession } from "./session";

/**
 * Throws unless `value` is undefined or has a `resetQueries` function: all
 * the timeout calls, so TanStack Query is never imported here.
 */
function checkQueryClient(
  value: unknown,
): asserts value is IdleTimeoutProps["queryClient"] {
  if (value === undefined) return;
  if (
    typeof value !== "object" ||
    value === null ||
    !("resetQueries" in value) ||
    typeof value.resetQueries !== "function"
  ) {
    throw new TypeError(
      "IdleTimeout: queryClient must be a TanStack Query QueryClient",
    );
  }
}

/** See `lib/idle/embed.ts`. */
export function IdleTimeout(props: IdleTimeoutProps) {
  // The callbacks as of the last render, for a session made once.
  const latest = useRef(props);
  latest.current = props;
  const [setup] = useState(() => {
    const { idleText, brand, language } = checkIdleOptions(
      "IdleTimeout",
      props,
    );
    if (props.container !== undefined && !(props.container instanceof Element))
      throw new TypeError("IdleTimeout: container must be an element");
    checkQueryClient(props.queryClient);
    // The host's cache held the last person's data: dropped before the next sees it.
    const reset = () => {
      const client = latest.current.queryClient;
      checkQueryClient(client);
      void client?.resetQueries();
    };
    const session = createIdleSession({
      ...props,
      onSignedOut: () => {
        reset();
        latest.current.onSignedOut?.();
      },
      onIdentityChange: () => {
        reset();
        latest.current.onIdentityChange?.();
      },
    });
    return {
      idleText,
      brand,
      session,
      language,
      localeController: createLocaleController(),
      // Read through the latest props, as the other callbacks are.
      localeSource:
        props.localeSource === undefined
          ? undefined
          : () => latest.current.localeSource?.(),
    };
  });
  const { session, idleText, brand } = setup;

  // The screens' root, made once the component is in a document; nothing
  // renders before it (the children wait for the first answer anyway).
  const [root, setRoot] = useState<IdleRoot | null>(null);
  useLayoutEffect(() => {
    const made = createIdleRoot(
      latest.current.container instanceof Element
        ? latest.current.container
        : document.body,
      latest.current.theme ?? "inherit",
      () => latest.current.themeSource?.(),
      "IdleTimeout",
    );
    setRoot(made);
    return () => {
      made.remove();
      setRoot(null);
    };
  }, []);
  // By value: a theme object written inline is a new object on each render.
  const themeKey = JSON.stringify(props.theme ?? "inherit");
  useLayoutEffect(() => {
    root?.setTheme(latest.current.theme ?? "inherit");
  }, [root, themeKey]);

  useEffect(
    () => session.watchOut((out) => latest.current.onCoveredChange?.(out)),
    [session],
  );

  // A new `locale` after the first render does what the mount's
  // `setLocale` does; the first is the language config's.
  const { locale } = props;
  const shownLocale = useRef(locale);
  useLayoutEffect(() => {
    if (shownLocale.current === locale) return;
    shownLocale.current = locale;
    const next = locale ?? "auto";
    checkLocaleChange("IdleTimeout", next);
    setup.localeController.set(next);
  }, [setup, locale]);

  if (root === null) return null;
  return (
    <IdleTimeoutContext value={session}>
      <UiRootContext value={root.element}>
        <I18nProvider
          config={setup.language}
          builtIn={LOCALE_LOADERS}
          localeSource={setup.localeSource}
          controller={setup.localeController}
        >
          <IdleMount
            session={session}
            idleText={idleText}
            brand={brand}
            portal={root.element}
            {...(props.appName === undefined ? {} : { appName: props.appName })}
            {...(props.who === undefined ? {} : { who: props.who })}
            {...(props.hideQuery === undefined
              ? {}
              : { hideQuery: props.hideQuery })}
            {...(props.onSignIn === undefined
              ? {}
              : { onSignIn: props.onSignIn })}
          >
            {props.children}
          </IdleMount>
        </I18nProvider>
      </UiRootContext>
    </IdleTimeoutContext>
  );
}
