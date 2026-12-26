/**
 * The app frame, the kit's (the user's rule: a UI never sets its own page
 * width), as the config's `shell` asks (embedding.md §2, §12 item 7).
 * `"full"`: the header with the title, the scope picker, the live badge, the
 * operator badge (who is signed in, and who acts for them), the
 * break-glass session and the theme; the section nav (only the sections
 * the operator may use on the scope); the screen in `<main>`. `"tabs"`: the
 * kit's compact bar, the sections as tabs and the scope picker, break-glass
 * badge and live badge, above the screen. `"none"`: the screen under a thin
 * bar of the scope picker, the operator badge and the break-glass badge,
 * so the operator can change scope and always sees who is signed in and an
 * elevated or borrowed session.
 */
import type { ReactNode } from "react";
import type { Section } from "./nav";
import { useUiConfig } from "../context";
import { LiveStatus } from "../live/LiveStatus";
import { AppNav, MenuButton, NavLabel } from "../../kit/components/AppNav";
import { BrandMark } from "../../kit/components/BrandMark";
import { useNavDrawer } from "../../kit/hooks/useNavDrawer";
import { FrameBar } from "../../kit/components/FrameBar";
import { Link } from "../router";
import { ScopePicker } from "../scope/ScopePicker";
import { BreakGlassBadge } from "./BreakGlassBadge";
import { OperatorBadge } from "./OperatorBadge";
import { LocalePicker } from "../../kit/i18n/LocalePicker";
import { ThemeToggle } from "./ThemeToggle";
import { useText } from "../../kit/i18n";
import { LAYOUT_TEXT } from "./text";
import { useSectionLabel } from "./sectionLabel";

/** Props of {@link Layout}. */
export interface LayoutProps {
  /** The sections the operator may use. */
  nav: readonly Section[];
  /** The query every nav link keeps (`?scope=`). */
  query: string;
  /** The screen. */
  children: ReactNode;
}

/** The skip link to the main landmark. */
function SkipLink() {
  const t = useText(LAYOUT_TEXT);
  return (
    <a
      className="skip-link"
      href="#main"
      onClick={(event) => {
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

/** See the module's description. */
export function Layout({ nav, query, children }: LayoutProps) {
  const config = useUiConfig();
  const label = useSectionLabel();
  if (config.shell === "tabs" || config.shell === "none") {
    return (
      <div
        className="app"
        data-shell={config.shell}
        data-testid="app-ready"
      >
        <SkipLink />
        <FrameBar
          brand={config.shell === "tabs" ? config.brand : null}
          tabs={
            config.shell === "tabs"
              ? nav.map((section) => (
                  <li key={section.id}>
                    <Link
                      to={`${section.path}${query}`}
                      activeMatch={section.path === "/" ? "exact" : "prefix"}
                      className="app-tab"
                    >
                      {label(section)}
                    </Link>
                  </li>
                ))
              : undefined
          }
          controls={
            <>
              <ScopePicker />
              <OperatorBadge />
              <BreakGlassBadge />
              {config.shell === "tabs" && <LiveStatus />}
            </>
          }
        />
        <Main>{children}</Main>
      </div>
    );
  }
  return <FullShell {...{ nav, query, children }} />;
}

/** Each section's icon in the nav: SVG path data in a 24 × 24 box (the kit's `NavIcon`). */
const SECTION_ICONS: Record<Section["id"], string> = {
  analytics: "M3 20h18 M6 20v-7 M11 20V5 M16 20v-10",
  services: "M4 4h16v6H4z M4 14h16v6H4z M8 7h.01 M8 17h.01",
  policies: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z",
  rules: "M3 5h18l-7 8v6l-4-2v-4z",
  lists: "M9 6h12 M9 12h12 M9 18h12 M4 6h.01 M4 12h.01 M4 18h.01",
  bans: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M5.6 5.6l12.8 12.8",
  events: "M3 12h4l3-8 4 16 3-8h4",
  audit: "M7 3h8l4 4v14H7z M15 3v4h4 M10 12h6 M10 16h6",
  approvals: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M8 12l3 3 5-6",
  agents:
    "M7 7h10v10H7z M10 3v4 M14 3v4 M10 17v4 M14 17v4 M3 10h4 M3 14h4 M17 10h4 M17 14h4",
  partners:
    "M8 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M16 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M2 20c0-3 3-5 6-5s6 2 6 5 M12 16c1-1 2.5-1 4-1 3 0 6 2 6 5",
  alerts: "M6 16v-5a6 6 0 1 1 12 0v5l2 2H4z M10 20a2 2 0 0 0 4 0",
  sessions:
    "M6 3h12 M6 21h12 M7 3c0 5 10 6 10 9s-10 4-10 9 M17 3c0 5-10 6-10 9s10 4 10 9",
  api: "M4 5h6a2 2 0 0 1 2 2v13a2 2 0 0 0-2-2H4z M20 5h-6a2 2 0 0 0-2 2v13a2 2 0 0 1 2-2h6z",
};

/** The full shell: the header, and the side nav (a rail, or a drawer on a phone, `AppNav`). */
function FullShell({ nav, query, children }: LayoutProps) {
  const config = useUiConfig();
  const drawer = useNavDrawer();
  const t = useText(LAYOUT_TEXT);
  const label = useSectionLabel();
  // On a phone the scope and the theme move into the drawer; the header
  // keeps the brand, the operator and the live status on one row.
  const tools = (
    <>
      <ScopePicker />
      <LocalePicker />
      <ThemeToggle />
    </>
  );
  return (
    <div
      className="app"
      data-shell="full"
      data-testid="app-ready"
    >
      <SkipLink />
      <header className="app-header">
        <MenuButton drawer={drawer} />
        <BrandMark brand={config.brand} />
        <Link
          to={`/${query}`}
          className="app-brand"
        >
          <span className="app-brand-title">{config.title}</span>
        </Link>
        {!drawer.phone && <ScopePicker />}
        <div className="app-header-end">
          <OperatorBadge />
          <BreakGlassBadge />
          <LiveStatus />
          {!drawer.phone && <LocalePicker />}
          {!drawer.phone && <ThemeToggle />}
        </div>
      </header>
      <div className="app-body">
        <AppNav
          drawer={drawer}
          label={t("sections")}
          testId="nav"
          tools={drawer.phone ? tools : undefined}
        >
          <ul>
            {nav.map((section) => (
              <li key={section.id}>
                <Link
                  to={`${section.path}${query}`}
                  activeMatch={section.path === "/" ? "exact" : "prefix"}
                  className="app-nav-link"
                  title={label(section)}
                >
                  <NavLabel icon={SECTION_ICONS[section.id]}>
                    {label(section)}
                  </NavLabel>
                </Link>
              </li>
            ))}
          </ul>
        </AppNav>
        <Main>{children}</Main>
      </div>
    </div>
  );
}
