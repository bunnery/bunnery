/**
 * What every UI's host-React embed shares (`@bunnery/ui/jobs/embed`,
 * `/security/embed`): the mount's core (`./mount.tsx`) as a component the
 * host's own React renders. The same root (`<div data-bun-ui="<ui>">`,
 * which `mount.css` is scoped to), prepared the same way
 * ({@link prepareMountRoot}); the same history, `fetch` and
 * `onUnauthorized` ({@link mountContext}); the same app tree, which each
 * UI's `mountApp.tsx` builds for both. What differs: the root is rendered
 * where the host places the component, in the host's tree (its providers,
 * error boundaries and `Suspense` around it), and the host's router talks
 * to it through props, `onNavigate` and `location`, instead of a handle,
 * and `theme` and `locale` in place of `setTheme()` and `setLocale()`.
 * The app renders inside the kit's `I18nProvider`, as a mount's does.
 * No stylesheet is imported here. Nothing runs at load.
 */
import type { ReactNode } from "react";
import type { MountOptions } from "../../lib/kit/browser/mount.ts";
import type { MountI18nConfig } from "./i18n/options";
import type {
  EnglishLoader,
  LocaleController,
  LocaleLoaders,
} from "./i18n/context";
import type { MountRenderContext, MountRootTheme, MountSetup } from "./mount";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { MOUNT_ROOT_ATTRIBUTE } from "../../lib/kit/scopeCss.ts";
import { resolveMountThemeInput } from "../../lib/kit/browser/themeColors.ts";
import type { SectionLabelsSource } from "./hostReportStore";
import { UiRootContext } from "./frame";
import { HostReportSlot } from "./hostReportSlot";
import { createSectionLabelsStore } from "./hostReportStore";
import { createLocaleController } from "./i18n/context";
import { I18nProvider } from "./i18n/provider";
import {
  checkLocaleChange,
  closeDialogs,
  hostCallbacks,
  mountContext,
  mountLanguage,
  prepareMountRoot,
  showsLocation,
} from "./mount";

/** What an embed adds to the mount's options. */
export interface EmbedOptions extends MountOptions {
  /** The host router's current path (with its query or without), read on every render when `onNavigate` is set. */
  location?: string;
}

/** Props of {@link EmbeddedUi}. */
export interface EmbeddedUiProps {
  /** The UI's name: the root's `data-bun-ui`. */
  ui: string;
  /** The component's name, which its `TypeError`s start with (`"JobsConsole"`). */
  name: string;
  /** The UI's `basePath`, normalized. */
  basePath: string;
  /** The host's props, the latest render's. */
  options: EmbedOptions;
  /** The statuses `onUnauthorized` is called for. Default `[401]`. */
  unauthorizedStatuses?: readonly number[];
  /** The UI's built-in translations, a chunk per locale. Default: none (English only). */
  locales?: LocaleLoaders;
  /** The UI's section names, for the host's `onSectionLabels`. Default: none (a UI without sections). */
  sectionLabels?: SectionLabelsSource;
  /** The UI's whole English, a chunk of its own, for `machineTranslation: "ahead"`. Default: none. */
  english?: EnglishLoader;
  /** Builds the app once (the same function the UI's mount renders); `dispose` runs when the component unmounts. */
  render: MountSetup["render"];
}

/** The app's tree, built once with its context. */
interface Built {
  /** What the app is built from. */
  context: Omit<MountRenderContext, "root">;
  /** The tree, once the root exists. */
  render: MountSetup["render"];
  /** The language settings, checked, with the host's source functions and `i18n`. */
  language: MountI18nConfig;
  /** Moves the shown language when the `locale` prop changes. */
  localeController: LocaleController;
  /** The host's `localeSource`, read through the latest props. */
  localeSource: (() => string | undefined) | undefined;
}

/**
 * Runs `dispose` when it unmounts. Placed after the app, its clean-up runs
 * after every clean-up of the app's (React unmounts a tree parent first,
 * then each child's subtree in order), so the app's queries have let go of
 * the cache before it is emptied, and none schedules a timer after.
 */
function DisposeAfter({ dispose }: { dispose: (() => void) | undefined }) {
  useEffect(() => () => dispose?.(), [dispose]);
  return null;
}

/** See the module's description. */
export function EmbeddedUi({
  ui,
  name,
  basePath,
  options,
  unauthorizedStatuses,
  locales,
  sectionLabels,
  english,
  render,
}: EmbeddedUiProps): ReactNode {
  // The callbacks as of the last render, for a context made once.
  const latest = useRef(options);
  latest.current = options;
  const [built] = useState<Built>(() => {
    // Checked when it first renders, as a mount checks: a bad theme renders nothing.
    resolveMountThemeInput(options.theme, (message) => {
      return new TypeError(`${name}: ${message}`);
    });
    const navigates = options.onNavigate !== undefined;
    const unauthorized = options.onUnauthorized !== undefined;
    const language = mountLanguage(name, options, locales, english);
    const context = mountContext(
      {
        ui,
        basePath,
        unauthorizedStatuses,
        options: {
          ...options,
          ...(navigates
            ? {
                onNavigate: (path, how) =>
                  latest.current.onNavigate?.(path, how),
              }
            : {}),
          ...(unauthorized
            ? {
                onUnauthorized: (status) =>
                  latest.current.onUnauthorized?.(status),
              }
            : {}),
        },
      },
      navigates ? options.location : undefined,
    );
    return {
      context,
      render,
      language,
      localeController: createLocaleController(),
      localeSource:
        options.localeSource === undefined
          ? undefined
          : () => latest.current.localeSource?.(),
    };
  });
  const { context } = built;
  const { history } = context;
  // The host's callbacks as of the last render; an embed has no `sectionLabels()`.
  const [report] = useState(() => ({
    callbacks: () => hostCallbacks(latest.current),
    store: createSectionLabelsStore(sectionLabels),
    source: sectionLabels,
  }));

  // The root is the element this component renders; the app renders into
  // it once it is prepared, before the browser paints.
  const element = useRef<HTMLDivElement>(null);
  const [app, setApp] = useState<{
    root: HTMLElement;
    node: ReactNode;
    dispose: (() => void) | undefined;
    theme: MountRootTheme;
  } | null>(null);
  useLayoutEffect(() => {
    const root = element.current!;
    const theme = prepareMountRoot(root, latest.current, name);
    const { node, dispose } = built.render({ root, ...context });
    setApp({ root, node, dispose, theme });
    return () => {
      closeDialogs(root);
      theme.stop();
      setApp(null);
    };
  }, [built, context, name]);

  // By value: a host's `theme={{ … }}` is a new object on every render.
  const themeKey = JSON.stringify(options.theme ?? "inherit");
  const shownTheme = useRef(themeKey);
  useLayoutEffect(() => {
    if (app === null || shownTheme.current === themeKey) return;
    shownTheme.current = themeKey;
    app.theme.set(latest.current.theme ?? "inherit", name);
  }, [app, themeKey, name]);

  // A new `locale` after the first render does what a mount's `setLocale`
  // does; the first is the language config's.
  const { locale } = options;
  const shownLocale = useRef(locale);
  useLayoutEffect(() => {
    if (shownLocale.current === locale) return;
    shownLocale.current = locale;
    const next = locale ?? "auto";
    checkLocaleChange(name, next);
    built.localeController.set(next);
  }, [built, locale, name]);

  const { location } = options;
  const navigates = options.onNavigate !== undefined;
  useLayoutEffect(() => {
    if (!navigates || location === undefined) return;
    if (!showsLocation(history.read(), location)) history.show(location);
  }, [history, navigates, location]);

  useEffect(() => () => history.dispose(), [history]);

  return (
    <div
      {...{ [MOUNT_ROOT_ATTRIBUTE]: ui }}
      ref={element}
    >
      {app === null ? null : (
        <UiRootContext value={app.root}>
          <I18nProvider
            config={built.language}
            builtIn={locales}
            localeSource={built.localeSource}
            controller={built.localeController}
          >
            {app.node}
            <HostReportSlot
              source={report.source}
              callbacks={report.callbacks}
              store={report.store}
            />
          </I18nProvider>
          <DisposeAfter dispose={app.dispose} />
        </UiRootContext>
      )}
    </div>
  );
}
