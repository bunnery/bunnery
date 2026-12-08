/**
 * Page-side responsive checks for the security UI's e2e
 * (`responsive.e2e.test.ts`), as scripts `Bun.WebView.evaluate` runs. Each
 * finding names its check and the element, so a failure points at the fix.
 * What they check:
 *
 * - **`sideways`**: the page scrolls sideways (`scrollWidth > innerWidth`).
 * - **`past-edge`**: an element sits past the viewport's left or right edge,
 *   outside any scroll container that itself fits.
 * - **`table-hidden`**: a table is wider than its wrapper, so some of its
 *   columns hide behind a scroll inside it.
 * - **`touch-target`**: a control (link, button, field, tab) is under
 *   44 × 44 px; a link inside running text, and a control parked above
 *   the page until focused (a skip link), are exempt, and a checkbox or
 *   radio is measured by its label.
 * - **`text-size`**: visible text is set under 14 px.
 * - **`nav`**: a link of the app's navigation sits outside the nav's box,
 *   so it is hidden until the nav is scrolled.
 * - **`obscured`**: something else is on top of a control's centre, so a
 *   tap there misses it. A control scrolled out of its own scrolling box
 *   (a sidebar's list) is clipped, not covered, and is not counted; nor is
 *   one under the sticky header or under a form's sticky action bar while
 *   it is stuck to the window's bottom (`.action-bar`, layout PR 5d):
 *   scrolling brings either out, as the bar is meant to stay in view.
 */
import { DESCRIBE, VISIBLE } from "./a11yChecks";

/** A check's name. */
export type ResponsiveCheck =
  | "sideways"
  | "past-edge"
  | "table-hidden"
  | "touch-target"
  | "text-size"
  | "nav"
  | "obscured";

/** Every check, in report order. */
export const RESPONSIVE_CHECKS: readonly ResponsiveCheck[] = [
  "sideways",
  "past-edge",
  "table-hidden",
  "touch-target",
  "text-size",
  "nav",
  "obscured",
];

/** What a check found on a page: how many elements, and a few named. */
export interface ResponsiveFinding {
  /** The check. */
  readonly check: ResponsiveCheck;
  /** How many elements failed it. */
  readonly count: number;
  /** Up to five of them, described. */
  readonly examples: readonly string[];
}

/** The smallest touch target, px (WCAG 2.5.5). */
export const MIN_TARGET = 44;

/** The smallest text, px. */
export const MIN_TEXT = 14;

/**
 * Page-side: runs `checks` on the page and returns one finding per check
 * that found something.
 */
export function checkResponsive(checks: readonly ResponsiveCheck[]): string {
  return `(() => {
  const checks = new Set(${JSON.stringify(checks)});
  const describe = ${DESCRIBE};
  const visible = ${VISIBLE};
  const vw = innerWidth, vh = innerHeight;
  const out = [];
  const report = (check, failed) => {
    if (failed.length > 0) out.push({ check, count: failed.length, examples: failed.slice(0, 5) });
  };
  const box = (el) => el.getBoundingClientRect();
  // A planted element (the negative control) is listed first, so the
  // examples always show it.
  const note = (list, el, text) => {
    if (el.closest("[data-planted], #planted-responsive")) list.unshift(text);
    else list.push(text);
  };
  const clippedBy = (el) => {
    for (let at = el.parentElement; at && at !== document.body; at = at.parentElement) {
      if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(at).overflowX)) return at;
    }
    return null;
  };
  const controls = () => [...document.querySelectorAll("a[href], button, input:not([type=hidden]), select, textarea, [role=tab], summary")]
    .filter((el) => visible(el) && !el.closest(".visually-hidden"));

  if (checks.has("sideways")) {
    const width = document.scrollingElement.scrollWidth;
    report("sideways", width > vw ? ["the page is " + width + "px wide in a " + vw + "px viewport"] : []);
  }

  if (checks.has("past-edge")) {
    const failed = [];
    for (const el of document.body.querySelectorAll("*")) {
      if (el.children.length > 0 && !["TABLE", "BUTTON", "SELECT", "INPUT", "TEXTAREA", "svg"].includes(el.tagName)) continue;
      if (!visible(el)) continue;
      const r = box(el);
      if (r.right <= vw + 1 && r.left >= -1) continue;
      const clip = clippedBy(el);
      if (clip) {
        const c = box(clip);
        if (c.right <= vw + 1 && c.left >= -1) continue;
      }
      note(failed, el, describe(el) + " @" + Math.round(r.left) + ".." + Math.round(r.right));
    }
    report("past-edge", failed);
  }

  if (checks.has("table-hidden")) {
    const failed = [];
    for (const table of document.querySelectorAll("main table, dialog table")) {
      if (!visible(table)) continue;
      const wrap = table.closest(".table-wrap") ?? table.parentElement;
      const hidden = Math.round(table.scrollWidth - wrap.clientWidth);
      if (hidden > 1) note(failed, table, describe(table).slice(0, 60) + " hides " + hidden + "px of " + table.querySelectorAll("thead th").length + " columns");
    }
    report("table-hidden", failed);
  }

  if (checks.has("touch-target")) {
    const failed = [];
    for (const el of controls()) {
      if (el.tagName === "A" && getComputedStyle(el).display === "inline") continue;
      let r = box(el);
      // Hidden until focused (a skip link parked above the page) or visually hidden.
      if (r.width <= 2 || r.height <= 2 || r.bottom <= 0) continue;
      if (el.tagName === "INPUT" && (el.type === "checkbox" || el.type === "radio")) {
        const label = el.closest("label") ?? el.labels?.[0];
        if (label) r = box(label);
      }
      if (r.width < ${MIN_TARGET} || r.height < ${MIN_TARGET}) note(failed, el, describe(el).slice(0, 60) + " " + Math.round(r.width) + "x" + Math.round(r.height));
    }
    report("touch-target", failed);
  }

  if (checks.has("text-size")) {
    const failed = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent.trim()) continue;
      const el = node.parentElement;
      if (!el || el.closest(".visually-hidden, script, style, template") || !visible(el)) continue;
      const size = parseFloat(getComputedStyle(el).fontSize);
      if (size < ${MIN_TEXT}) note(failed, el, describe(el).slice(0, 60) + " " + Math.round(size * 10) / 10 + "px");
    }
    report("text-size", failed);
  }

  if (checks.has("nav")) {
    const failed = [];
    const nav = document.querySelector(".app-nav");
    if (nav && visible(nav)) {
      const n = box(nav);
      for (const link of nav.querySelectorAll("a[href]")) {
        if (!visible(link)) continue;
        const r = box(link);
        if (r.right > Math.min(n.right, vw) + 1 || r.left < Math.max(n.left, 0) - 1) note(failed, link, describe(link).slice(0, 60));
      }
    }
    report("nav", failed);
  }

  if (checks.has("obscured")) {
    const failed = [];
    const header = document.querySelector(".app-header");
    const top = header && /sticky|fixed/.test(getComputedStyle(header).position) ? box(header).bottom : 0;
    // A sticky action bar stuck to the window's bottom: a control it
    // covers is reached by scrolling, as one under the header is.
    const stuck = [...document.querySelectorAll(".action-bar")].filter(
      (bar) => getComputedStyle(bar).position === "sticky" && box(bar).bottom >= vh - 2,
    );
    const dialog = document.querySelector("dialog[open]");
    for (const el of controls()) {
      if (dialog && !dialog.contains(el)) continue;
      const r = box(el);
      if (r.width <= 2 || r.height <= 2) continue;
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      if (y < top + 2 || y > vh - 2 || x < 0 || x > vw) continue;
      // Scrolled out of its own scrolling box (a sidebar's list): clipped,
      // not covered; scrolling that box brings it back.
      let clipped = false;
      for (let at = el.parentElement; at && at !== document.body; at = at.parentElement) {
        const style = getComputedStyle(at);
        if (!/(auto|scroll|hidden|clip)/.test(style.overflowX + style.overflowY)) continue;
        const c = box(at);
        if (x < c.left || x > c.right || y < c.top || y > c.bottom) { clipped = true; break; }
      }
      if (clipped) continue;
      const hit = document.elementFromPoint(x, y);
      if (!hit || hit === el || el.contains(hit) || hit.contains(el)) continue;
      if (el.labels && [...el.labels].some((label) => label === hit || label.contains(hit))) continue;
      if (stuck.some((bar) => bar.contains(hit) && !bar.contains(el))) continue;
      note(failed, el, describe(el).slice(0, 50) + " under " + describe(hit).slice(0, 50));
    }
    report("obscured", failed);
  }
  return out;
})()`;
}

/**
 * Page-side: plants one problem for each check (the negative controls),
 * each element marked `data-planted`. Styles go through the CSSOM: the
 * UI's strict CSP drops `style` attributes.
 */
export const PLANT_RESPONSIVE = `(() => {
  const main = document.querySelector("main");
  const box = document.createElement("div");
  box.id = "planted-responsive";
  const add = (parent, tag, planted, text, style = {}) => {
    const el = document.createElement(tag);
    if (planted) el.setAttribute("data-planted", planted);
    if (text) el.textContent = text;
    Object.assign(el.style, style);
    parent.append(el);
    return el;
  };
  // sideways and past-edge: a block wider than any viewport.
  add(box, "div", "wide", "wide", { width: "4000px", height: "4px" });
  // table-hidden: a wide table in a narrow scrolling wrapper.
  const wrap = add(box, "div", "", "", { width: "200px", overflowX: "auto" });
  wrap.className = "table-wrap";
  const table = add(wrap, "table", "table", "", { width: "900px" });
  const row = table.createTHead().insertRow();
  for (let i = 0; i < 6; i++) row.append(Object.assign(document.createElement("th"), { textContent: "column " + i }));
  // touch-target: a tiny button.
  add(box, "button", "tiny", "x", { width: "20px", height: "20px", padding: "0", minHeight: "0", minWidth: "0" });
  // text-size: small print.
  add(box, "p", "small-print", "small print", { fontSize: "10px" });
  // obscured: a button with a block on top of it.
  const holder = add(box, "div", "", "", { position: "relative", width: "120px", height: "48px" });
  add(holder, "button", "covered", "covered", { width: "120px", height: "48px" });
  add(holder, "div", "cover", "", { position: "absolute", inset: "0", background: "transparent", zIndex: "5" });
  main.prepend(box);
  // nav: a link pushed out of the nav's box.
  const nav = document.querySelector(".app-nav");
  const link = add(nav, "a", "nav-link", "off the edge", { position: "relative", left: "5000px" });
  link.href = "#off-the-edge";
  return true;
})()`;
