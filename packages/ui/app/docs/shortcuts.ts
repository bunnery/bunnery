/**
 * The viewer's one keyboard shortcut, as pure functions over a key event, so
 * the rules (and the "not while typing" guard) are testable without rendering.
 */

/**
 * Marks a screen's search box for the `/` shortcut:
 * `<input {...SEARCH_SHORTCUT} />`. It also sets `aria-keyshortcuts`, so a
 * screen reader announces the shortcut on the box.
 */
export const SEARCH_SHORTCUT = {
  "data-shortcut": "search",
  "aria-keyshortcuts": "/",
} as const;

/** Whether the event comes from somewhere the user types: a shortcut must not steal the key. */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (typeof Element === "undefined" || !(target instanceof Element)) {
    return false;
  }
  if (
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  ) {
    return true;
  }
  if (target instanceof HTMLInputElement) {
    return ![
      "checkbox",
      "radio",
      "button",
      "submit",
      "reset",
      "range",
      "color",
      "file",
    ].includes(target.type);
  }
  return (
    (target instanceof HTMLElement && target.isContentEditable) ||
    target.closest("[contenteditable]:not([contenteditable='false'])") !== null
  );
}

/** The parts of a key event {@link shortcutFor} reads. */
export interface ShortcutKeyEvent {
  /** `KeyboardEvent.key`. */
  key: string;
  /** Where it happened. */
  target: EventTarget | null;
  /** Modifier state. */
  ctrlKey: boolean;
  /** Modifier state. */
  metaKey: boolean;
  /** Modifier state. */
  altKey: boolean;
  /** Something else handled it already. */
  defaultPrevented: boolean;
  /** IME composition in progress. */
  isComposing?: boolean;
}

/**
 * The shortcut a key press means, or `null`. Nothing fires while typing in
 * a field, with Ctrl/Meta/Alt held (the browser's own shortcuts), during
 * composition, or after another handler took the key.
 */
export function shortcutFor(event: ShortcutKeyEvent): "focus-search" | null {
  if (
    event.defaultPrevented ||
    event.isComposing ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey ||
    isTypingTarget(event.target)
  ) {
    return null;
  }
  return event.key === "/" ? "focus-search" : null;
}

/** The current screen's search box (the first enabled one marked with {@link SEARCH_SHORTCUT}), if it has one. */
export function findSearchBox(root: ParentNode): HTMLInputElement | null {
  const candidates = root.querySelectorAll<HTMLInputElement>(
    '[data-shortcut="search"]',
  );
  for (const candidate of Array.from(candidates)) {
    if (!candidate.disabled && candidate.closest("[inert],[hidden]") === null) {
      return candidate;
    }
  }
  return null;
}
