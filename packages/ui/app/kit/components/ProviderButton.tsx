/**
 * `ProviderButton`: one way to sign in with another service ("Continue with
 * Example ID"), full width, text only (no brand mark), marked when it was the
 * person's last way in.
 */
import type { ButtonHTMLAttributes } from "react";
import { useText } from "../i18n/context";
import { providerText } from "./text";
import { cx } from "./classNames";

/** Props of {@link ProviderButton}. */
export interface ProviderButtonProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  "children" | "type"
> {
  /** The service's name, as people know it ("Example ID"). */
  provider: string;
  /** Whether it was the person's last way in. Default: `false`. */
  lastUsed?: boolean;
  /** Whether its request is out: the button says it is working and takes no click. Default: `false`. */
  busy?: boolean;
}

/** See the module comment. */
export function ProviderButton({
  provider,
  lastUsed = false,
  busy = false,
  className,
  disabled,
  ...rest
}: ProviderButtonProps) {
  const t = useText(providerText);
  return (
    <button
      {...rest}
      type="button"
      className={cx("btn btn-secondary provider-button", className)}
      disabled={disabled === true || busy}
      aria-busy={busy || undefined}
    >
      <span>{t("continueWith", { provider })}</span>
      {lastUsed && (
        <span className="provider-button-last">{t("lastUsed")}</span>
      )}
    </button>
  );
}
