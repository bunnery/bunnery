import { useEffect, useState } from "react";
import { useText } from "../i18n/context";
import { defineMessages } from "../i18n/define";
import { Button } from "./Button";
import { cx } from "./classNames";
import { COPY_FEEDBACK_MS, copyText } from "./copy";

/** The button's words. */
const COPY_TEXT = defineMessages("kit.copy", {
  /** The button, unless the screen names it. */
  copy: "Copy",
  /** Said for a moment once the text is on the clipboard. */
  copied: "Copied",
  /** Said for a moment when the browser refused the clipboard. */
  failed: "Copy failed",
});

/** Props of {@link CopyButton}. */
export interface CopyButtonProps {
  /** What to copy, or a function producing it on click (so a large payload is only serialised when asked). */
  text: string | (() => string);
  /** The button's visible text. Defaults to the `kit.copy.copy` message, "Copy" in English. */
  label?: string;
  /** Accessible name when it differs from `label`, e.g. `"Copy job id"`. */
  ariaLabel?: string;
  /** Size. Defaults to `"sm"`. */
  size?: "sm" | "md";
  /** Extra class names. */
  className?: string;
  /** Called after each attempt with whether the clipboard write succeeded. */
  onCopied?: (ok: boolean) => void;
}

/**
 * Copies text to the clipboard and says so: the label turns into "Copied"
 * (or "Copy failed") for {@link COPY_FEEDBACK_MS}, announced politely.
 */
export function CopyButton({
  text,
  label,
  ariaLabel,
  size = "sm",
  className,
  onCopied,
}: CopyButtonProps) {
  const t = useText(COPY_TEXT);
  const [status, setStatus] = useState<"idle" | "copied" | "failed">("idle");

  useEffect(() => {
    if (status === "idle") {
      return;
    }
    const timer = setTimeout(setStatus, COPY_FEEDBACK_MS, "idle");
    return () => clearTimeout(timer);
  }, [status]);

  const onClick = async () => {
    const ok = await copyText(typeof text === "function" ? text() : text);
    setStatus(ok ? "copied" : "failed");
    onCopied?.(ok);
  };

  return (
    <Button
      variant="ghost"
      size={size}
      className={cx("copy-button", className)}
      aria-label={ariaLabel}
      data-status={status}
      onClick={() => void onClick()}
    >
      <span aria-live="polite">
        {status === "copied"
          ? t("copied")
          : status === "failed"
            ? t("failed")
            : (label ?? t("copy"))}
      </span>
    </Button>
  );
}
