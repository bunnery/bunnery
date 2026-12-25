/**
 * The break-glass sign-in (the user's decision, PR-U1): the account's
 * password and an authenticator code, `POST /break-glass/session`; the
 * token answered is kept in `sessionStorage` (cleared when the tab closes,
 * on expiry, or on a `401`) and sent with every call. Offered from the
 * "Sign in required" view only when the API has the account.
 */
import { useState } from "react";
import { Button } from "../../kit/components/Button";
import { Field } from "../../kit/components/Field";
import { TextInput } from "../../kit/components/inputs";
import { dataOf } from "../api/client";
import { isApiError } from "../api/errors";
import { useSecurityClient } from "../context";
import { useText } from "../../kit/i18n";
import { BREAK_GLASS_TEXT } from "./text";

/** Props of {@link BreakGlassForm}. */
export interface BreakGlassFormProps {
  /** Called once a session is kept. */
  onSignedIn: () => void;
}

/** See the module's description. */
export function BreakGlassForm({ onSignedIn }: BreakGlassFormProps) {
  const api = useSecurityClient();
  const t = useText(BREAK_GLASS_TEXT);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const session = await dataOf(
        api.client.post("/break-glass/session", { body: { password, code } }),
      );
      api.breakGlass.save({
        token: session.token,
        expiresAt: session.expiresAt,
        header: session.header,
      });
      setPassword("");
      setCode("");
      onSignedIn();
    } catch (failure) {
      setError(
        isApiError(failure) && failure.status === 429
          ? t("locked")
          : isApiError(failure) && failure.status === 401
            ? t("wrong")
            : t("failed"),
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="break-glass-form"
      data-testid="break-glass-form"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <h2>{t("title")}</h2>
      <p>{t("intro")}</p>
      <Field
        label={t("password")}
        required
      >
        <TextInput
          placeholder={t("passwordPlaceholder")}
          type="password"
          value={password}
          onChange={setPassword}
          autoComplete="current-password"
        />
      </Field>
      <Field
        label={t("code")}
        required
      >
        <TextInput
          placeholder={t("codePlaceholder")}
          value={code}
          onChange={setCode}
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
        />
      </Field>
      {error === null ? null : (
        <p
          className="break-glass-error"
          role="alert"
          data-testid="break-glass-error"
        >
          {error}
        </p>
      )}
      <Button
        type="submit"
        variant="primary"
        disabled={busy || password === "" || code.length !== 6}
      >
        {t("submit")}
      </Button>
    </form>
  );
}
