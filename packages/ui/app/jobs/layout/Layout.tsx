import type { ReactNode } from "react";
import type { NavDrawer } from "../../kit/hooks/useNavDrawer";
import type { NavItem } from "./nav";
import { AppNav, MenuButton, NavLabel } from "../../kit/components/AppNav";
import { BrandMark } from "../../kit/components/BrandMark";
import { useNavDrawer } from "../../kit/hooks/useNavDrawer";
import { Chip } from "../../kit/components/Badge";
import { FrameBar } from "../../kit/components/FrameBar";
import { useUiConfig } from "../context";
import { useMeta } from "../meta/hooks";
import { Link } from "../router";
import { KeyboardShortcuts } from "./KeyboardShortcuts";
import { LiveStatus } from "./LiveStatus";
import { LocalePicker } from "../../kit/i18n/LocalePicker";
import { ThemeToggle } from "./ThemeToggle";
import { useText } from "../../kit/i18n";
import { LAYOUT_TEXT } from "./text";

/** Props of {@link Layout}. */
export interface LayoutProps {
  /** The entries the caller can use. */
  nav: readonly NavItem[];
  /** The current screen. */
  children: ReactNode;
}

/** The namespace, driver and mode chips. */
function Chips() {
  const meta = useMeta();
  const t = useText(LAYOUT_TEXT);
  return (
    <div
      className="app-chips"
      aria-label={t("chips")}
    >
      <Chip
        label={t("chipNamespace")}
        value={meta.namespace}
      />
      <Chip
        label={t("chipDriver")}
        value={meta.driver.name}
      />
      <Chip
        label={t("chipMode")}
        value={meta.mode}
      />
      {meta.readOnly && (
        <Chip
          label={t("chipReadOnly")}
          value={t("chipYes")}
        />
      )}
    </div>
  );
}

/**
 * The header: the menu button (phones), brand, namespace/driver/mode chips,
 * live status, theme toggle. On a phone the chips and the theme move into
 * the nav drawer, so the header stays one 56 px row.
 */
export function Header({ drawer }: { drawer: NavDrawer }) {
  const config = useUiConfig();
  return (
    <header className="app-header">
      <MenuButton drawer={drawer} />
      <BrandMark brand={config.brand} />
      <Link
        to="/"
        className="app-brand"
      >
        <span className="app-brand-title">{config.title}</span>
      </Link>
      {!drawer.phone && <Chips />}
      <div className="app-header-end">
        <LiveStatus />
        {!drawer.phone && <LocalePicker />}
        {!drawer.phone && <ThemeToggle />}
      </div>
    </header>
  );
}

/** Each top-level section's icon in the nav: SVG path data in a 24 × 24 box (the kit's `NavIcon`). */
const SECTION_ICONS: Partial<Record<NavItem["id"], string>> = {
  overview: "M4 4h7v7H4z M13 4h7v7h-7z M4 13h7v7H4z M13 13h7v7h-7z",
  queues: "M3 13l3-8h12l3 8v6H3z M3 13h5l1 2h6l1-2h5",
  workers:
    "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z M12 2v3 M12 19v3 M2 12h3 M19 12h3 M5 5l2.1 2.1 M16.9 16.9 19 19 M5 19l2.1-2.1 M16.9 7.1 19 5",
  summoning: "M13 2 4 14h7l-1 8 9-12h-7z",
  providers: "M7 18h10a4 4 0 0 0 .5-8A6 6 0 0 0 6 9.5 4.3 4.3 0 0 0 7 18z",
  runners: "M7 4l13 8-13 8z",
  events: "M3 12h4l3-8 4 16 3-8h4",
  docs: "M4 5h6a2 2 0 0 1 2 2v13a2 2 0 0 0-2-2H4z M20 5h-6a2 2 0 0 0-2 2v13a2 2 0 0 1 2-2h6z",
};

/** The section nav: a rail, or a drawer on a phone (the kit's `AppNav`). */
export function Sidebar({
  nav,
  drawer,
}: {
  /** The entries the caller can use. */
  nav: readonly NavItem[];
  /** The drawer the nav is on a phone. */
  drawer: NavDrawer;
}) {
  const t = useText(LAYOUT_TEXT);
  return (
    <AppNav
      drawer={drawer}
      label={t("sections")}
      tools={
        drawer.phone ? (
          <>
            <Chips />
            <LocalePicker />
            <ThemeToggle />
          </>
        ) : undefined
      }
    >
      <NavList items={nav} />
    </AppNav>
  );
}

/**
 * One level of the section nav. A parent entry (API docs) is current only on
 * its own page, so exactly one link carries `aria-current="page"`; its
 * children match their whole subtree.
 */
function NavList({
  items,
  nested = false,
}: {
  /** The entries at this level. */
  items: readonly NavItem[];
  /** Whether this list sits under a parent entry. */
  nested?: boolean;
}) {
  return (
    <ul className={nested ? "app-nav-sub" : undefined}>
      {items.map((item) => (
        <li key={item.id}>
          <Link
            to={item.to}
            activeMatch={item.children?.length ? "exact" : "prefix"}
            className="app-nav-link"
            title={item.label}
          >
            <NavLabel icon={nested ? undefined : SECTION_ICONS[item.id]}>
              {item.label}
            </NavLabel>
          </Link>
          {item.children?.length ? (
            <NavList
              items={item.children}
              nested
            />
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** The skip link to the main landmark. */
function SkipLink() {
  const t = useText(LAYOUT_TEXT);
  return (
    <a
      className="skip-link"
      href="#main"
      onClick={(event) => {
        // Focus the main landmark directly: a fragment navigation would
        // put `#main` in the app's URL, and not every browser moves focus.
        const main = document.getElementById("main");
        if (main) {
          event.preventDefault();
          main.focus();
        }
      }}
    >
      {t("skip")}
    </a>
  );
}

/** The screen's landmark. */
function Main({ children }: { children: ReactNode }) {
  return (
    <main
      id="main"
      className="app-main"
      tabIndex={-1}
    >
      {children}
    </main>
  );
}

/**
 * The app frame, as the config's `shell` asks (embedding.md §2, §12 item 7).
 * `"full"`: a skip link to the main landmark, the header (banner), the
 * section nav and the screen in `<main>`. `"tabs"`: the kit's compact bar,
 * the top-level sections as tabs and the live status, above the screen.
 * `"none"`: the screen alone. The keyboard shortcuts (`/` and `?`, see
 * `shortcuts.ts`) are there in every mode. Its root carries
 * `data-testid="app-ready"`: it renders only once the bootstrap loaded, and
 * the E2E smoke waits on it.
 */
export function Layout({ nav, children }: LayoutProps) {
  const { shell, brand } = useUiConfig();
  if (shell === "full") return <FullShell nav={nav}>{children}</FullShell>;
  return (
    <div
      className="app"
      data-shell={shell}
      data-testid="app-ready"
    >
      {shell === "tabs" && (
        <>
          <SkipLink />
          <FrameBar
            tabs={nav.map((item) => (
              <li key={item.id}>
                <Link
                  to={item.to}
                  activeMatch="prefix"
                  className="app-tab"
                >
                  {item.label}
                </Link>
              </li>
            ))}
            controls={<LiveStatus />}
            brand={brand}
          />
        </>
      )}
      <Main>{children}</Main>
      <KeyboardShortcuts />
    </div>
  );
}

/** The full shell: skip link, header, the section nav and the screen. */
function FullShell({ nav, children }: LayoutProps) {
  const drawer = useNavDrawer();
  return (
    <div
      className="app"
      data-shell="full"
      data-testid="app-ready"
    >
      <SkipLink />
      <Header drawer={drawer} />
      <div className="app-body">
        <Sidebar
          nav={nav}
          drawer={drawer}
        />
        <Main>{children}</Main>
      </div>
      <KeyboardShortcuts />
    </div>
  );
}
