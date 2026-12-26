/**
 * A form's place for a CAPTCHA widget, above its button: empty and taking
 * no room until a request of this form needs a token. It marks itself as
 * the sending form's slot when the form is submitted.
 */
import type { CaptchaGate, CaptchaSlotHandle } from "./gate";
import { useEffect, useRef, useState } from "react";
import { useText } from "../../kit/i18n/context";
import { captchaText } from "../text/captcha";
import { releaseSlot } from "./gate";

/** Props of {@link CaptchaSlot}. */
export interface CaptchaSlotProps {
  /** The gate the pages' client sends through. */
  gate: CaptchaGate;
}

/** See the module comment. */
export function CaptchaSlot({ gate }: CaptchaSlotProps) {
  const t = useText(captchaText);
  const holder = useRef<HTMLDivElement>(null);
  const [prompt, setPrompt] = useState(false);
  useEffect(() => {
    const element = holder.current;
    if (element === null) return;
    const slot: CaptchaSlotHandle = { element, show: setPrompt };
    gate.slots.push(slot);
    const form = element.closest("form");
    const sent = (): void => {
      gate.active = slot;
    };
    // Loaded on the first touch of the form, before it is sent: a refusal
    // may come with a ban on the page's later requests.
    const warm = (): void => {
      gate.warm();
    };
    form?.addEventListener("submit", sent);
    form?.addEventListener("focusin", warm, { once: true });
    form?.addEventListener("pointerdown", warm, { once: true });
    return () => {
      form?.removeEventListener("submit", sent);
      form?.removeEventListener("focusin", warm);
      form?.removeEventListener("pointerdown", warm);
      releaseSlot(gate, slot);
    };
  }, [gate]);
  return (
    <div
      className="auth-captcha"
      role="group"
      aria-label={t("label")}
    >
      {prompt && (
        <p
          className="auth-captcha-prompt"
          role="status"
        >
          {t("prompt")}
        </p>
      )}
      <div
        ref={holder}
        className="auth-captcha-widget"
      />
    </div>
  );
}
