/**
 * The loading-to-content transition every UI inherits from the kit. A
 * loading state (the {@link Spinner}, a skeleton) takes {@link revealOnLeave}
 * as its root element's `ref`. When React removes that element, the content
 * it made room for fades in (`data-enter`, drawn by base.css), and the
 * loading state fades out where it stood, so neither switch is a hard cut.
 *
 * Nothing on a screen has to opt in: whatever React puts beside the leaving
 * element in the same commit is the content that replaced it, whichever
 * branch of the screen rendered it. A background refetch never shows the
 * loading state, so it never replays the transition. Under
 * `prefers-reduced-motion: reduce` nothing is marked and no exit is drawn:
 * the change is instant.
 *
 * It holds no timer and no window or document listener: the work is one
 * microtask after the commit, and each mark ends on its element's own
 * `animationend`.
 */
import type { RefCallback } from "react";

/** The attribute that marks content entering after a loading state; base.css fades it in. */
export const ENTER_ATTRIBUTE = "data-enter";

/** The attribute on the copy of a leaving loading state while it fades out. */
export const LEAVE_ATTRIBUTE = "data-leave";

/** The custom property holding the opacity a leaving copy fades out from; base.css reads it. */
export const LEAVE_FROM_PROPERTY = "--leave-from";

/**
 * How many levels above the leaving element are compared. The content may
 * replace an ancestor rather than the element itself (a card holding the
 * spinner swapped for a table): the nearest ancestor still in the document
 * is the one whose new children are the content.
 */
const ANCESTOR_DEPTH = 3;

/** One ancestor of the leaving element, with the children it had before the commit. */
interface AncestorSnapshot {
  /** The ancestor. */
  element: Element;
  /** Its element children before the commit. */
  children: ReadonlySet<Element>;
}

/** What is measured of the leaving element before React removes it. */
interface LeavingSnapshot {
  /** Its ancestors, nearest first. */
  ancestors: AncestorSnapshot[];
  /** Its copy to fade out, or `null` when none is drawn. */
  copy: HTMLElement | null;
  /** Where its copy goes: the open dialog it was in, the UI's mount root, or the body. */
  layer: Element | null;
  /** Where it was on screen. */
  rect: DOMRect | null;
}

/** Whether the reader asked for reduced motion. */
export function prefersReducedMotion(): boolean {
  return (
    typeof matchMedia === "function" &&
    matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * A `ref` for a loading state's root element: when the element is removed,
 * the content that replaced it enters with a fade, and the element fades out
 * where it was. Put it on the element itself, not on a wrapper that stays.
 */
export const revealOnLeave: RefCallback<HTMLElement> = (node) => {
  if (node === null) return;
  return () => {
    if (prefersReducedMotion()) return;
    const snapshot = measure(node);
    queueMicrotask(() => reveal(node, snapshot));
  };
};

/** Records the ancestors' children and, when it is on show, a copy of the element. */
function measure(node: HTMLElement): LeavingSnapshot {
  const ancestors: AncestorSnapshot[] = [];
  for (
    let element = node.parentElement;
    element !== null && ancestors.length < ANCESTOR_DEPTH;
    element = element.parentElement
  ) {
    ancestors.push({ element, children: new Set(element.children) });
  }
  const snapshot: LeavingSnapshot = {
    ancestors,
    copy: null,
    layer: null,
    rect: null,
  };
  if (!node.isConnected || document.visibilityState === "hidden") {
    return snapshot;
  }
  // The box first: it is cheap, and empty where nothing is laid out.
  const rect = node.getBoundingClientRect();
  if (rect.width === 0 || rect.height === 0) return snapshot;
  const opacity = Number.parseFloat(getComputedStyle(node).opacity);
  if (!(opacity > 0.05)) return snapshot;
  const copy = node.cloneNode(true);
  if (!(copy instanceof HTMLElement)) return snapshot;
  copy.removeAttribute("id");
  copy.removeAttribute("role");
  copy.removeAttribute("data-testid");
  for (const labelled of copy.querySelectorAll("[id],[role],[data-testid]")) {
    labelled.removeAttribute("id");
    labelled.removeAttribute("role");
    labelled.removeAttribute("data-testid");
  }
  copy.setAttribute(LEAVE_ATTRIBUTE, "");
  copy.setAttribute("aria-hidden", "true");
  copy.inert = true;
  copy.style.setProperty(LEAVE_FROM_PROPERTY, String(opacity));
  snapshot.copy = copy;
  snapshot.layer =
    node.closest("dialog[open]") ??
    node.closest("[data-bun-ui]") ??
    document.body;
  snapshot.rect = rect;
  return snapshot;
}

/** After the commit: marks the content that arrived, and draws the element's exit. */
function reveal(node: HTMLElement, snapshot: LeavingSnapshot): void {
  // Still in the document: not a removal (StrictMode's second ref pass).
  if (node.isConnected) return;
  const ancestor = snapshot.ancestors.find(
    ({ element }) => element.isConnected,
  );
  if (ancestor === undefined) return;
  let entered = false;
  for (const child of ancestor.element.children) {
    if (ancestor.children.has(child) || child.hasAttribute(LEAVE_ATTRIBUTE)) {
      continue;
    }
    markEntering(child);
    entered = true;
  }
  if (entered) drawExit(snapshot);
}

/** Marks `element` as entering until its fade ends. */
function markEntering(element: Element): void {
  element.setAttribute(ENTER_ATTRIBUTE, "");
  const done = (event: Event) => {
    if (event.target !== element) return;
    element.removeAttribute(ENTER_ATTRIBUTE);
    element.removeEventListener("animationend", done);
    element.removeEventListener("animationcancel", done);
  };
  element.addEventListener("animationend", done);
  element.addEventListener("animationcancel", done);
}

/**
 * Lays the leaving element's copy over the place it left and lets base.css
 * fade it out, removing it when the fade ends. Where no stylesheet animates
 * it (a test DOM, a stylesheet that failed to load), the copy goes at once.
 */
function drawExit({ copy, layer, rect }: LeavingSnapshot): void {
  if (copy === null || layer === null || rect === null || !layer.isConnected) {
    return;
  }
  copy.style.position = "fixed";
  copy.style.top = "0px";
  copy.style.left = "0px";
  copy.style.width = `${rect.width}px`;
  copy.style.height = `${rect.height}px`;
  copy.style.margin = "0";
  copy.style.boxSizing = "border-box";
  layer.append(copy);
  if (!getComputedStyle(copy).animationName.includes("kit-leave")) {
    copy.remove();
    return;
  }
  // A transformed ancestor moves a fixed box's origin: place it by measuring.
  const placed = copy.getBoundingClientRect();
  copy.style.top = `${rect.top - placed.top}px`;
  copy.style.left = `${rect.left - placed.left}px`;
  const done = (event: Event) => {
    if (event.target !== copy) return;
    copy.removeEventListener("animationend", done);
    copy.removeEventListener("animationcancel", done);
    copy.remove();
  };
  copy.addEventListener("animationend", done);
  copy.addEventListener("animationcancel", done);
}
