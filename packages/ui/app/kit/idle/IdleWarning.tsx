/**
 * The idle popup (plan §9.1): "{app} is checking that you are still there" with the countdown,
 * "Sign out now" and "Stay signed in".
 *
 * A native modal `<dialog>` kept in the document and opened and closed with
 * `showModal()`/`close()`, rather than the kit's `Dialog` (which unmounts on
 * close): kept, its leaving fades as its arriving does, in CSS alone
 * (`idle.css`). It wears the kit dialog's classes, so it looks like one.
 *
 * Focus starts on "Stay signed in" and stays inside; Escape and a click
 * outside do nothing. Opened later than any dialog of the page, it sits above
 * it in the top layer. Screen readers hear the title and message once, as
 * the dialog opens, then the time left at 30 and at 10 seconds through a
 * polite live region; the clock itself (`role="timer"`) is never announced.
 */
import type { KeyboardEvent, SyntheticEvent } from "react";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "../components/Button";
import { cx } from "../components/classNames";
import { focusableIn } from "../components/focusable";
import { useText } from "../i18n/context";
import { announcement, formatCountdown } from "./format";
import { IDLE_TEXT } from "./text";
import { useIdleWords } from "./words";

/** The last seconds, shown with more urgency. */
const URGENT_SECONDS = 10;

/** Props of {@link IdleWarning}. */
export interface IdleWarningProps {
  /** Whether the popup shows. */
  open: boolean;
  /** Whole seconds left; `null` while closed. */
  secondsLeft: number | null;
  /** What happens at zero: the sentence differs. */
  onExpire: "logout" | "lock";
  /** Whether the server could not be reached (it is being retried). */
  unreachable: boolean;
  /** Whether "Stay signed in" is on its way to the server. */
  confirming: boolean;
  /** Whether "Sign out now" is on its way. */
  signingOut: boolean;
  /** "Stay signed in". */
  onStay: () => void;
  /** "Sign out now". */
  onSignOut: () => void;
  /** The heading. Default: the `kit.idle.warningTitle` message, "This page is checking that you are still there" in English. */
  title?: string;
}

/** The popup. */
export function IdleWarning({
  open,
  secondsLeft,
  onExpire,
  unreachable,
  confirming,
  signingOut,
  onStay,
  onSignOut,
  title,
}: IdleWarningProps) {
  const t = useText(IDLE_TEXT);
  const words = useIdleWords();
  const ref = useRef<HTMLDialogElement>(null);
  const stayRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const messageId = useId();
  const openingId = useId();
  // The seconds left when it opened: the opening sentence, and which of
  // the 30 and 10 second announcements are still to come.
  const [openedAt, setOpenedAt] = useState<number | null>(null);
  if (open && openedAt === null && secondsLeft !== null) {
    setOpenedAt(secondsLeft);
  } else if (!open && openedAt !== null) {
    setOpenedAt(null);
  }

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog || !open) return;
    const opener =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    if (!dialog.open) {
      if (typeof dialog.showModal === "function") dialog.showModal();
      else dialog.setAttribute("open", "");
    }
    stayRef.current?.focus();
    return () => {
      if (dialog.open) {
        if (typeof dialog.close === "function") dialog.close();
        else dialog.removeAttribute("open");
      }
      // Back to where the person was, unless the page went (time was up).
      if (opener?.isConnected && document.activeElement !== opener)
        opener.focus({ preventScroll: true });
    };
  }, [open]);

  const onKeyDown = (event: KeyboardEvent<HTMLDialogElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (event.key !== "Tab" || !ref.current) return;
    const focusable = focusableIn(ref.current);
    if (focusable.length === 0) {
      event.preventDefault();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement;
    const inside = active instanceof Node && ref.current.contains(active);
    if (event.shiftKey && (active === first || !inside)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || !inside)) {
      event.preventDefault();
      first.focus();
    }
  };

  // Escape can arrive as `cancel` alone; the popup never closes that way.
  const onCancel = (event: SyntheticEvent<HTMLDialogElement>) =>
    event.preventDefault();

  const seconds = secondsLeft ?? openedAt ?? 0;
  const urgent = open && seconds <= URGENT_SECONDS;
  const sentence = onExpire === "lock" ? t("lockWhenUp") : t("signOutWhenUp");

  return (
    <dialog
      ref={ref}
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={`${messageId} ${openingId}`}
      className={cx("dialog", "dialog-sm", "idle-warning")}
      data-urgent={urgent || undefined}
      data-testid="idle-warning"
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onCancel={onCancel}
    >
      <div className="dialog-panel">
        <h2
          id={titleId}
          className="dialog-title"
        >
          {title ?? t("warningTitle", { app: t("thisPage") })}
        </h2>
        <div className="idle-warning-clock">
          <p
            role="timer"
            aria-atomic="true"
            className="idle-countdown"
            data-testid="idle-countdown"
          >
            {formatCountdown(seconds)}
          </p>
          <p
            id={messageId}
            className="idle-warning-message"
          >
            {sentence}
          </p>
          <span
            id={openingId}
            className="visually-hidden"
          >
            {openedAt === null ? "" : words.timeLeft(openedAt)}
          </span>
        </div>
        <p
          className="visually-hidden"
          aria-live="polite"
          aria-atomic="true"
          data-testid="idle-announcement"
        >
          {open && openedAt !== null
            ? announcement(openedAt, seconds, words.timeLeft)
            : ""}
        </p>
        <p
          role="status"
          className="idle-problem"
        >
          {unreachable ? t("retrying") : ""}
        </p>
        <div className="dialog-footer idle-warning-actions">
          <Button
            onClick={onSignOut}
            disabled={signingOut}
            aria-busy={signingOut || undefined}
          >
            {signingOut ? t("signingOut") : t("signOutNow")}
          </Button>
          <Button
            ref={stayRef}
            variant="primary"
            onClick={onStay}
            aria-busy={confirming || undefined}
            aria-disabled={confirming || undefined}
          >
            {t("staySignedIn")}
          </Button>
        </div>
      </div>
    </dialog>
  );
}
