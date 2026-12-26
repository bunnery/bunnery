/**
 * A secret the API shows this once (an agent's key, a channel's signing
 * secret): shown with a copy button and a warning that it will not be
 * shown again; the caller forgets it when the operator dismisses it.
 */
import { Button } from "../../kit/components/Button";
import type { ReactNode } from "react";
import { CopyButton } from "../../kit/components/CopyButton";
import { useText } from "../../kit/i18n";
import { SECRET_ONCE_TEXT } from "./secretOnceText";

/** What the secret is, in bold. */
function strongTag(children: ReactNode): ReactNode {
  return <strong>{children}</strong>;
}

/** Props of {@link SecretOnce}. */
export interface SecretOnceProps {
  /** What it is (“The agent's secret”). */
  label: string;
  /** The secret. */
  secret: string;
  /** Where it goes, for people (“Configure the agent with it”). */
  use: string;
  /** Forgets it. */
  onDone: () => void;
}

/** See the module's description. */
export function SecretOnce({ label, secret, use, onDone }: SecretOnceProps) {
  const t = useText(SECRET_ONCE_TEXT);
  return (
    <section
      className="card secret-once-card"
      role="alert"
      aria-label={label}
      data-testid="secret-once"
    >
      <div className="card-body">
        <p>{t.rich("shown", { label, use, strong: strongTag })}</p>
        <p className="secret-once">
          <code data-testid="secret-value">{secret}</code>
          <CopyButton
            text={secret}
            ariaLabel={t("copyLabel", { label: label.toLowerCase() })}
          />
        </p>
        <Button
          size="sm"
          data-testid="secret-done"
          onClick={onDone}
        >
          {t("done")}
        </Button>
      </div>
    </section>
  );
}
