/**
 * The full shell's side nav, in the kit so every UI's frame behaves alike
 * (the base styles' "Frame" and "Nav: rail and drawer" draw it):
 *
 * - 1280 px and wider: the nav at its full width, an icon beside each label.
 * - 768 to 1279 px: an icon rail, each label a tooltip; a toggle at its top
 *   widens it to the full nav, and back.
 * - Below 768 px: hidden behind the header's {@link MenuButton}; open, it is
 *   a drawer over the page with a backdrop, the UI's header tools at its top
 *   ({@link AppNavProps.tools}). Escape, the backdrop or following a link
 *   closes it, and focus goes back to the menu button.
 *
 * The widths are the window's (media queries), so a UI mounted with
 * `shell: "full"` in a narrower host area follows the window, not the area.
 */
import type { ReactNode } from "react";
import type { NavDrawer } from "../hooks/useNavDrawer";
import { useEffect, useRef, useState } from "react";
import { useText } from "../i18n/context";
import { defineMessages } from "../i18n/define";
import { NavIcon } from "./NavIcon";

/** The nav's own controls' names. */
const NAV_TEXT = defineMessages("kit.nav", {
  /** The header's menu button, which opens the nav on a phone. */
  menu: "Menu",
  /** The button that narrows the nav to its icons. */
  collapse: "Collapse navigation",
  /** The button that widens the nav to show its labels. */
  expand: "Expand navigation",
});

/** The frame's own icons: the menu button's and the rail toggle's, as SVG path data in a 24 × 24 box. */
const FRAME_ICONS = {
  menu: "M4 6h16 M4 12h16 M4 18h16",
  chevronLeft: "M15 6l-6 6 6 6",
  chevronRight: "M9 6l6 6-6 6",
} as const;

/** Props of {@link MenuButton}. */
export interface MenuButtonProps {
  /** The drawer it opens. */
  drawer: NavDrawer;
}

/** The header's menu button, shown below 768 px only (base styles). */
export function MenuButton({ drawer }: MenuButtonProps) {
  const t = useText(NAV_TEXT);
  return (
    <button
      ref={drawer.buttonRef}
      type="button"
      className="app-menu-button"
      aria-label={t("menu")}
      aria-expanded={drawer.open}
      aria-controls={drawer.navId}
      data-testid="nav-menu"
      onClick={drawer.toggle}
    >
      <NavIcon path={FRAME_ICONS.menu} />
    </button>
  );
}

/** Props of {@link AppNav}. */
export interface AppNavProps {
  /** The drawer this nav is, below 768 px. */
  drawer: NavDrawer;
  /** The landmark's name (`"Sections"`). */
  label: string;
  /** The UI's header tools, shown at the drawer's top on a phone; the UI renders them in its header otherwise. */
  tools?: ReactNode;
  /** A `data-testid` for the nav element. */
  testId?: string;
  /** The nav's list. */
  children: ReactNode;
}

/** See the module's description. */
export function AppNav({
  drawer,
  label,
  tools,
  testId,
  children,
}: AppNavProps) {
  const ref = useRef<HTMLElement>(null);
  const t = useText(NAV_TEXT);
  const [expanded, setExpanded] = useState(false);
  const { open, close, buttonRef } = drawer;

  useEffect(() => {
    if (!open) return;
    const nav = ref.current;
    const button = buttonRef.current;
    // The first control shown (the rail's toggle is not, on a phone).
    const controls = nav?.querySelectorAll<HTMLElement>(
      "a[href], button, select, input",
    );
    [...(controls ?? [])]
      .find((element) => element.getClientRects().length > 0)
      ?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      // Closing with focus inside: give it back to the menu button.
      if (nav?.contains(document.activeElement)) button?.focus();
    };
  }, [open, close, buttonRef]);

  return (
    <>
      {open && (
        <div
          className="app-nav-backdrop"
          data-testid="nav-backdrop"
          onClick={close}
        />
      )}
      <nav
        ref={ref}
        id={drawer.navId}
        className="app-nav"
        aria-label={label}
        data-testid={testId}
        data-open={open ? "true" : "false"}
        data-expanded={expanded ? "true" : "false"}
        onClick={(event) => {
          // Following a link closes the drawer.
          const { target } = event;
          if (target instanceof Element && target.closest("a[href]")) close();
        }}
      >
        <button
          type="button"
          className="app-nav-expand"
          aria-label={expanded ? t("collapse") : t("expand")}
          aria-expanded={expanded}
          aria-controls={drawer.navId}
          data-testid="nav-expand"
          onClick={() => setExpanded((was) => !was)}
        >
          <NavIcon
            path={expanded ? FRAME_ICONS.chevronLeft : FRAME_ICONS.chevronRight}
            mirror
          />
        </button>
        {tools !== undefined && <div className="app-nav-tools">{tools}</div>}
        {children}
      </nav>
    </>
  );
}

/** Props of {@link NavLabel}. */
export interface NavLabelProps {
  /** The section's icon as SVG path data (24 × 24), or none (a sub-entry). */
  icon?: string;
  /** The visible label, also the rail's tooltip. */
  children: string;
}

/** A nav link's content: its icon and its label, which the rail hides visually (it stays the link's name). */
export function NavLabel({ icon, children }: NavLabelProps) {
  return (
    <>
      {icon !== undefined && (
        <NavIcon
          path={icon}
          className="nav-icon app-nav-icon"
        />
      )}
      <span className="app-nav-label">{children}</span>
    </>
  );
}
