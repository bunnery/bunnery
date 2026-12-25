import type {
  KeyboardEvent,
  MouseEvent,
  ReactNode,
  RefObject,
  SyntheticEvent,
} from "react";
import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { Button } from "./Button";
import { DIALOG_EXIT_CAP_MS } from "./dialogTiming";
import { cx } from "./classNames";
import { focusableIn } from "./focusable";
import { useText } from "../i18n/context";
import { defineMessages } from "../i18n/define";

/** The dialog's own words. */
const DIALOG_TEXT = defineMessages("kit.dialog", {
  /** The close button's name (it shows a ×). */
  close: "Close",
});

/** Props of {@link Dialog}. */
export interface DialogProps {
  /** Whether the dialog is showing. The content only mounts while open, so its state resets on each opening. */
  open: boolean;
  /** Asks to close: Escape, a backdrop click or the close button. The caller sets `open` to `false`. */
  onClose: () => void;
  /** The heading; it labels the dialog (`aria-labelledby`). */
  title: ReactNode;
  /** A sentence under the title; it describes the dialog (`aria-describedby`). */
  description?: ReactNode;
  /** The body. */
  children?: ReactNode;
  /** Actions along the bottom, usually {@link Button}s; the primary one last. */
  footer?: ReactNode;
  /** Close on Escape. Defaults to `true`; turn off while something is pending. */
  closeOnEscape?: boolean;
  /** Close on a click outside the panel. Defaults to `true`. */
  closeOnBackdrop?: boolean;
  /** Show the × button in the header. Defaults to `true`. */
  showCloseButton?: boolean;
  /** Width. Defaults to `"md"` (`sm` 400px, `md` 560px, `lg` 800px, each capped at the viewport). */
  size?: "sm" | "md" | "lg";
  /** What to focus on open. Defaults to the first focusable element in the body, then the footer, then the panel. */
  initialFocusRef?: RefObject<HTMLElement | null>;
  /** `"alertdialog"` for a confirmation that interrupts. Defaults to `"dialog"`. */
  role?: "dialog" | "alertdialog";
  /** Extra class names on the panel. */
  className?: string;
}

/** What a {@link DialogPresence} tells the dialogs inside it. */
interface DialogPresenceState {
  /** The presence was closed: its dialogs leave. */
  closing: boolean;
  /** A dialog inside it has left. */
  onExited: () => void;
}

/** The nearest {@link DialogPresence}, if any. */
const DialogPresenceContext = createContext<DialogPresenceState | null>(null);

/**
 * A modal on the native `<dialog>` element (`showModal()`, so the page
 * behind is inert and it sits in the top layer; no portal needed).
 *
 * Tab and Shift+Tab cycle inside it; Escape and a backdrop click call
 * `onClose` when allowed; on close, focus returns to whatever had it when
 * the dialog opened.
 *
 * It fades and rises in as it opens and fades out as it closes (200 ms,
 * `components.css`; none under reduced motion). Closing closes the native
 * element at once, so the page is usable and focus is back straight away,
 * and keeps it in the document until its running transitions end (at most
 * {@link DIALOG_EXIT_CAP_MS}); a new opening in the meantime starts afresh.
 */
export function Dialog(props: DialogProps) {
  const presence = useContext(DialogPresenceContext);
  const open = props.open && presence?.closing !== true;
  const [present, setPresent] = useState(open);
  const [opening, setOpening] = useState(0);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setPresent(true);
      setOpening((count) => count + 1);
    }
  }
  if (!present) return null;
  return (
    <OpenDialog
      key={opening}
      {...props}
      closing={!open}
      onExited={() => {
        setPresent(false);
        presence?.onExited();
      }}
    />
  );
}

/** Props of {@link DialogPresence}. */
export interface DialogPresenceProps {
  /** Whether the content is showing. */
  open: boolean;
  /** The content: a component that renders an always-open {@link Dialog}, mounted afresh on each opening. */
  children: ReactNode;
}

/**
 * For a dialog whose state must reset on each opening: renders `children`
 * while `open`, mounted afresh each time, and once closed keeps them until
 * the {@link Dialog} inside has left (its closing transition), instead of
 * unmounting them at once, which would cut the transition. The dialog
 * inside passes `open` as `true`; the presence closes it.
 *
 * ```tsx
 * return <DialogPresence open={props.open}><OpenMyDialog {...props} /></DialogPresence>;
 * ```
 */
export function DialogPresence(props: DialogPresenceProps) {
  const { children } = props;
  // Inside another presence that is closing, this one closes too.
  const parent = useContext(DialogPresenceContext);
  const open = props.open && parent?.closing !== true;
  const [present, setPresent] = useState(open);
  const [opening, setOpening] = useState(0);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setPresent(true);
      setOpening((count) => count + 1);
    }
  }
  // A content with no dialog open never calls back: it goes after the cap.
  useEffect(() => {
    if (open || !present) return;
    const timer = setTimeout(() => {
      setPresent(false);
      parent?.onExited();
    }, DIALOG_EXIT_CAP_MS + 100);
    return () => clearTimeout(timer);
  }, [open, present, parent]);
  if (!present) return null;
  return (
    <DialogPresenceContext
      key={opening}
      value={{
        closing: !open,
        onExited: () => {
          setPresent(false);
          parent?.onExited();
        },
      }}
    >
      {children}
    </DialogPresenceContext>
  );
}

/** Props of {@link OpenDialog}: the dialog's, and its leaving. */
interface OpenDialogProps extends DialogProps {
  /** Whether it is leaving: closed, and kept until its transition ends. */
  closing: boolean;
  /** Called once it has left. */
  onExited: () => void;
}

/** The mounted dialog: mount is "open", `closing` then unmount is "close". */
function OpenDialog({
  closing,
  onExited,
  onClose,
  title,
  description,
  children,
  footer,
  closeOnEscape = true,
  closeOnBackdrop = true,
  showCloseButton = true,
  size = "md",
  initialFocusRef,
  role = "dialog",
  className,
}: OpenDialogProps) {
  const t = useText(DIALOG_TEXT);
  const ref = useRef<HTMLDialogElement>(null);
  /** Whatever had focus when it opened; `null` once focus went back to it. */
  const openerRef = useRef<HTMLElement | null>(null);
  const onExitedRef = useRef(onExited);
  onExitedRef.current = onExited;
  const bodyRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descriptionId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) {
      return;
    }
    openerRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    if (!dialog.open) {
      if (typeof dialog.showModal === "function") {
        dialog.showModal();
      } else {
        dialog.setAttribute("open", "");
      }
    }
    const target =
      initialFocusRef?.current ??
      (bodyRef.current && focusableIn(bodyRef.current)[0]) ??
      focusableIn(dialog).find((element) => !element.dataset.dialogClose) ??
      dialog;
    target.focus();
    return () => {
      if (dialog.open && typeof dialog.close === "function") {
        dialog.close();
      }
      restoreFocus(openerRef);
    };
    // Runs once per opening (the ref objects are stable).
  }, [initialFocusRef]);

  // Leaving: close the element now (the page is usable again and focus goes
  // back), and unmount once its transitions have run.
  useEffect(() => {
    if (!closing) {
      return;
    }
    const dialog = ref.current;
    if (dialog?.open && typeof dialog.close === "function") {
      dialog.close();
    } else {
      dialog?.removeAttribute("open");
    }
    restoreFocus(openerRef);
    // The opener could not take focus back (gone, or disabled by what the
    // dialog did): leave none in the closed dialog, as unmounting would, so
    // the page sees focus on <body> and can place it.
    const active = document.activeElement;
    if (active instanceof HTMLElement && dialog?.contains(active) === true) {
      active.blur();
    }
    const running =
      typeof dialog?.getAnimations === "function" ? dialog.getAnimations() : [];
    let done = false;
    let cap: ReturnType<typeof setTimeout> | undefined;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(cap);
      onExitedRef.current();
    };
    cap = setTimeout(finish, DIALOG_EXIT_CAP_MS);
    if (running.length === 0) {
      finish();
    } else {
      void Promise.allSettled(running.map((each) => each.finished)).then(
        finish,
      );
    }
    return () => {
      done = true;
      clearTimeout(cap);
    };
  }, [closing]);

  const onKeyDown = (event: KeyboardEvent<HTMLDialogElement>) => {
    if (closing) {
      return;
    }
    if (event.key === "Escape") {
      // Stop the native `cancel` so the element's open state stays ours.
      event.preventDefault();
      event.stopPropagation();
      if (closeOnEscape) {
        onClose();
      }
      return;
    }
    if (event.key !== "Tab" || !ref.current) {
      return;
    }
    const focusable = focusableIn(ref.current);
    if (focusable.length === 0) {
      event.preventDefault();
      ref.current.focus();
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

  // Escape in a real browser can arrive as `cancel` without a keydown we saw.
  const onCancel = (event: SyntheticEvent<HTMLDialogElement>) => {
    event.preventDefault();
    if (closeOnEscape) {
      onClose();
    }
  };

  // The panel fills the element, so a click whose target is the element
  // itself landed on the backdrop.
  const onClick = (event: MouseEvent<HTMLDialogElement>) => {
    if (!closing && closeOnBackdrop && event.target === event.currentTarget) {
      onClose();
    }
  };

  return (
    // The keyboard handling lives on the dialog element (Escape and the
    // focus trap); a backdrop click is a pointer-only convenience.
    <dialog
      ref={ref}
      role={role === "alertdialog" ? "alertdialog" : undefined}
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      className={cx("dialog", `dialog-${size}`, className)}
      data-state={closing ? "closing" : "open"}
      inert={closing || undefined}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onCancel={onCancel}
      onClick={onClick}
    >
      <div className="dialog-panel">
        <div className="dialog-header">
          <h2
            id={titleId}
            className="dialog-title"
          >
            {title}
          </h2>
          {showCloseButton && (
            <Button
              variant="ghost"
              size="sm"
              className="dialog-close"
              aria-label={t("close")}
              data-dialog-close="true"
              onClick={onClose}
            >
              <span aria-hidden="true">×</span>
            </Button>
          )}
        </div>
        {description && (
          <p
            id={descriptionId}
            className="dialog-description"
          >
            {description}
          </p>
        )}
        {children !== undefined && (
          <div
            ref={bodyRef}
            className="dialog-body"
          >
            {children}
          </div>
        )}
        {footer && <div className="dialog-footer">{footer}</div>}
      </div>
    </dialog>
  );
}

/** Gives focus back to whoever had it when the dialog opened, once. */
function restoreFocus(opener: { current: HTMLElement | null }): void {
  const element = opener.current;
  opener.current = null;
  if (element?.isConnected) {
    element.focus();
  }
}
