/**
 * The nav drawer's state (the kit's `AppNav` and `MenuButton`): open or
 * closed, and whether the window is phone-sized, where the nav is a drawer.
 */
import type { RefObject } from "react";
import { useCallback, useId, useRef, useState } from "react";
import { PHONE_FRAME_QUERY, useMediaQuery } from "./useMediaQuery";

/** The drawer's state, shared by the menu button and the nav. */
export interface NavDrawer {
  /** Whether the drawer is open (phones only; wider, the nav is always shown). */
  open: boolean;
  /** Opens or closes it. */
  toggle: () => void;
  /** Closes it. */
  close: () => void;
  /** Whether the window is phone-sized, so the drawer is in use. */
  phone: boolean;
  /** The nav's id, for the menu button's `aria-controls`. */
  navId: string;
  /** The menu button, which gets focus back when the drawer closes. */
  buttonRef: RefObject<HTMLButtonElement | null>;
}

/** The drawer's state; it closes by itself when the window widens past a phone's. */
export function useNavDrawer(): NavDrawer {
  const [open, setOpen] = useState(false);
  const phone = useMediaQuery(PHONE_FRAME_QUERY);
  const navId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  const toggle = useCallback(() => setOpen((was) => !was), []);
  // Widening past a phone's closes it (adjusted while rendering, not in an effect).
  const [wasPhone, setWasPhone] = useState(phone);
  if (phone !== wasPhone) {
    setWasPhone(phone);
    if (!phone) setOpen(false);
  }
  return { open: open && phone, toggle, close, phone, navId, buttonRef };
}
