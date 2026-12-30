/**
 * One sign-in page inside a host's own layout (`<SignInForm>` and the
 * others in `./forms.tsx` and `./account.tsx`), over an
 * {@link AuthUiProvider} that reads the configuration once and keeps the
 * session for every page and for `useAuthUi()`.
 *
 * Each page is the full UI's page, unchanged: it renders through the kit's
 * `EmbeddedUi` (the `<div data-bun-ui="auth">` root, the theme, the
 * language) with a router pinned to its own path. A move it makes (its
 * "Create one", the next step of a sign-in) goes to the host's `hrefs`
 * entry for that page, through `onNavigate` or a page load; a page with no
 * entry is `authUi()`'s own under `basePath`.
 */
import type { ReactNode } from "react";
import type {
  AuthPageName,
  AuthPageProps,
  AuthUiHrefs,
  AuthUiProviderProps,
  AuthUiSession,
} from "../../../lib/auth/embed.ts";
import type { AuthLeaveDetail } from "../../../lib/auth/mount.ts";
import type { MountSetup } from "../../kit/mount";
import type { ProviderReady, ProviderValue } from "./context";
import type { RouterHistory } from "../../kit/routing";
import type { AuthContextValue } from "../context";
import {
  createContext,
  Suspense,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Button } from "../../kit/components/Button";
import { EmbeddedUi } from "../../kit/embed";
import { useText } from "../../kit/i18n/context";
import { checkTransport, hrefUnder, mountFetch } from "../../kit/mount";
import { ParamsContext, stripBasePath } from "../../kit/routing";
import { createAuthApi } from "../api/client";
import { widgetsFrom } from "../captcha/fromModule";
import { createCaptchaGate } from "../captcha/gate";
import { AuthContext } from "../context";
import { leaveFor } from "../flow";
import { PageErrorBoundary } from "../frame/PageErrorBoundary";
import { PageLoading } from "../frame/PageLoading";
import { LOCALE_LOADERS } from "../locales.gen";
import {
  authClient,
  checkAuthOptions,
  loadAuthConfig,
  mountedConfig,
} from "../mountOptions";
import { RouterProvider } from "../router";
import { frameText } from "../text/frame";
import { useCall } from "../useCall";
import { ProviderContext, useProvider } from "./context";

/** Each page's path under `basePath`, by the name `hrefs` uses. */
const PAGE_PATHS: Readonly<Record<AuthPageName, string>> = {
  signIn: "/sign-in",
  signUp: "/sign-up",
  checkEmail: "/check-email",
  forgotPassword: "/forgot-password",
  resetPassword: "/reset-password",
  verifyEmail: "/verify-email",
  signOut: "/sign-out",
  twoFactor: "/two-factor",
  twoFactorSetup: "/account/two-factor",
  magicLink: "/sign-in/link",
  emailCode: "/sign-in/code",
  account: "/account",
  accountSecurity: "/account/security",
  accountSessions: "/account/sessions",
  organizations: "/account/organizations",
  confirm: "/confirm",
};

/** Whether `name` is one of the pages. */
function isPageName(name: string): name is AuthPageName {
  return Object.hasOwn(PAGE_PATHS, name);
}

/** The page names, by path. */
const PAGE_BY_PATH: ReadonlyMap<string, AuthPageName> = (() => {
  const byPath = new Map<string, AuthPageName>();
  for (const [name, path] of Object.entries(PAGE_PATHS)) {
    if (isPageName(name)) byPath.set(path, name);
  }
  return byPath;
})();

/** Checks `hrefs`: an object of strings by page name. */
function checkHrefs(hrefs: unknown): asserts hrefs is AuthUiHrefs | undefined {
  if (hrefs === undefined) return;
  if (typeof hrefs !== "object" || hrefs === null || Array.isArray(hrefs)) {
    throw new TypeError("AuthUiProvider: hrefs must be an object");
  }
  for (const [name, href] of Object.entries(hrefs)) {
    if (!Object.hasOwn(PAGE_PATHS, name)) {
      throw new TypeError(
        `AuthUiProvider: hrefs.${name} is not one of the pages (${Object.keys(PAGE_PATHS).join(", ")})`,
      );
    }
    if (typeof href !== "string" || href === "") {
      throw new TypeError(
        `AuthUiProvider: hrefs.${name} must be a non-empty string`,
      );
    }
  }
}

/** `href` with `search` (`?a=b`) added to any query it has. */
function withQuery(href: string, search: string): string {
  if (search === "" || search === "?") return href;
  return href.includes("?") ? `${href}&${search.slice(1)}` : `${href}${search}`;
}

/** See `lib/auth/embed.ts`. */
export function AuthUiProvider(props: AuthUiProviderProps): ReactNode {
  const latest = useRef(props);
  latest.current = props;
  // Checked and set up once, when it first renders, as the embed is.
  const [setup] = useState(() => {
    const basePath = checkAuthOptions(props, "AuthUiProvider");
    checkHrefs(props.hrefs);
    checkTransport("auth", props);
    const {
      hrefs: _hrefs,
      children: _children,
      onNavigate: _onNavigate,
      ...embedOptions
    } = props;
    return {
      basePath,
      embedOptions,
      client: authClient(mountFetch(props), props.credentials),
      widgets: widgetsFrom(props.captcha),
    };
  });
  const { basePath, client, embedOptions, widgets } = setup;

  const served = useCall(
    async (signal) => loadAuthConfig(latest.current, client, signal),
    { immediate: [] },
  );
  const read = served.state.status === "done" ? served.state.data : null;
  const ready = useMemo<ProviderReady | null>(() => {
    if (read === null) return null;
    const config = mountedConfig(read, latest.current, basePath, "none");
    const captcha = createCaptchaGate(config, widgets, client.fetch);
    return {
      config,
      api: createAuthApi(config, { ...client, fetch: captcha.fetch }),
      captcha,
      ...(client.fetch === undefined ? {} : { fetch: client.fetch }),
    };
  }, [read, basePath, client, widgets]);

  const [session, setSession] = useState<AuthUiSession | null | undefined>();
  const refresh = useCallback(async () => {
    if (ready === null) return;
    try {
      const result = await ready.api.get("/get-session", {});
      if (result.ok) {
        setSession(result.data ?? null);
      } else if (result.status === 401) {
        setSession(null);
      }
    } catch {
      // Unreachable: the session stays as it was known.
    }
  }, [ready]);
  useEffect(() => {
    void refresh();
  }, [refresh]);

  const signOut = useCallback(async () => {
    if (ready === null) return false;
    const result = await ready.api.post("/sign-out", { body: {} });
    await refresh();
    return result.ok;
  }, [ready, refresh]);

  const value = useMemo<ProviderValue>(
    () => ({
      embedOptions,
      basePath,
      ready,
      failed: served.state.status === "failed",
      retry: () => void served.run(),
      session,
      refresh,
      signOut,
      leave: (target, reason, onSignedIn) => {
        const host =
          reason === "signed-in"
            ? (onSignedIn ?? latest.current.onSignedIn)
            : latest.current.onSignedOut;
        void refresh();
        if (host === undefined) leaveFor(target);
        else host({ target });
      },
      go: (url, replace) => {
        const parsed = new URL(url, "http://pages.invalid");
        const path = stripBasePath(parsed.pathname, basePath);
        const name = path === null ? undefined : PAGE_BY_PATH.get(path);
        const own =
          name === undefined ? undefined : latest.current.hrefs?.[name];
        const href =
          own === undefined ? url : withQuery(own, parsed.search) + parsed.hash;
        const { onNavigate } = latest.current;
        if (onNavigate !== undefined) onNavigate(href, { replace });
        else if (replace) window.location.replace(href);
        else window.location.assign(href);
      },
    }),
    [embedOptions, basePath, ready, served, session, refresh, signOut],
  );
  return <ProviderContext value={value}>{props.children}</ProviderContext>;
}

/** What a single page renders: its path, its route parameters and its page. */
interface PageSpec {
  /** Its path under `basePath`, parameters filled in. */
  readonly path: string;
  /** The route's parameters (`{ id }`), if it has any. */
  readonly params: Readonly<Record<string, string>> | undefined;
  /** The host's `onSignedIn` for this page. */
  readonly onSignedIn: ((detail: AuthLeaveDetail) => void) | undefined;
  /** The page. */
  readonly element: ReactNode;
}

/** Carries the {@link PageSpec} into the page's tree. */
const PageContext = createContext<PageSpec | null>(null);

/** A router history pinned to one page: it reads that page, and hands every move to the provider. */
function pinnedHistory(provider: ProviderValue, path: string): RouterHistory {
  return {
    read: () => ({
      pathname: hrefUnder(provider.basePath, path),
      search: typeof window === "undefined" ? "" : window.location.search,
    }),
    go: (url, replace) => provider.go(url, replace),
    listen: (onChange) => {
      window.addEventListener("popstate", onChange);
      return () => window.removeEventListener("popstate", onChange);
    },
  };
}

/** The page, once the provider has the configuration; a skeleton, or a retry, until then. */
function PageBody(): ReactNode {
  const provider = useProvider("A sign-in page");
  const page = use(PageContext)!;
  const t = useText(frameText);
  const history = useMemo(
    () => pinnedHistory(provider, page.path),
    [provider, page.path],
  );
  const { ready, leave } = provider;
  const { onSignedIn } = page;
  const value = useMemo<AuthContextValue | null>(
    () =>
      ready === null
        ? null
        : {
            config: ready.config,
            api: ready.api,
            captcha: ready.captcha,
            ...(ready.fetch === undefined ? {} : { fetch: ready.fetch }),
            single: true,
            leave: (target, reason) => leave(target, reason, onSignedIn),
          },
    [ready, leave, onSignedIn],
  );
  if (provider.failed) {
    return (
      <div className="auth-single">
        <section className="auth-card">
          <h2 className="auth-title">{t("configFailedTitle")}</h2>
          <p className="auth-intro">{t("configFailedBody")}</p>
          <Button
            variant="primary"
            className="auth-submit"
            onClick={provider.retry}
          >
            {t("tryAgain")}
          </Button>
        </section>
      </div>
    );
  }
  if (value === null) {
    return (
      <div className="auth-single">
        <PageLoading />
      </div>
    );
  }
  const element =
    page.params === undefined ? (
      page.element
    ) : (
      <ParamsContext value={page.params}>{page.element}</ParamsContext>
    );
  return (
    <AuthContext value={value}>
      <RouterProvider
        basePath={value.config.basePath}
        history={history}
      >
        <div className="auth-single">
          <PageErrorBoundary resetKey={page.path}>
            <Suspense fallback={<PageLoading />}>{element}</Suspense>
          </PageErrorBoundary>
        </div>
      </RouterProvider>
    </AuthContext>
  );
}

/** Props of {@link SinglePage}. */
interface SinglePageProps extends AuthPageProps {
  /** The component's name, for its errors. */
  name: string;
  /** Its path under `basePath`, parameters filled in. */
  path: string;
  /** The route's parameters, if it has any. */
  params?: Readonly<Record<string, string>>;
  /** The page. */
  children: ReactNode;
}

/** One page of the sign-in pages in the host's layout; see the module comment. */
export function SinglePage({
  name,
  path,
  params,
  onSignedIn,
  children,
}: SinglePageProps): ReactNode {
  const provider = useProvider(name);
  if (onSignedIn !== undefined && typeof onSignedIn !== "function") {
    throw new TypeError(`${name}: onSignedIn must be a function`);
  }
  const spec = useMemo<PageSpec>(
    () => ({ path, params, onSignedIn, element: children }),
    [path, params, onSignedIn, children],
  );
  // The tree is made once; it reads the page through PageContext.
  const [render] = useState<MountSetup["render"]>(() => () => ({
    node: <PageBody />,
  }));
  return (
    <PageContext value={spec}>
      <EmbeddedUi
        ui="auth"
        name={name}
        basePath={provider.basePath}
        options={provider.embedOptions}
        locales={LOCALE_LOADERS}
        english={() => import("../../../lib/auth/english.gen.json")}
        render={render}
      />
    </PageContext>
  );
}
