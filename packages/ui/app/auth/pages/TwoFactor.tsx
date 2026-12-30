/**
 * The second step after a password, for an account with two-factor sign-in:
 * a code from an authenticator app, a code sent by e-mail or text (when the
 * app sends them), or a backup code. Which ways are offered follows what
 * better-auth answered the sign-in with (the `methods` the sign-in page
 * passes on) and what the app has on. "Trust this device" shows only when
 * the app's `twoFactor.trustDevice` allows it. Once confirmed, on to the
 * flow's target.
 */
import type { FormEvent } from "react";
import { useRef, useState } from "react";
import { Button } from "../../kit/components/Button";
import { CodeInput } from "../../kit/components/CodeInput";
import { Field } from "../../kit/components/Field";
import { Checkbox, TextInput } from "../../kit/components/inputs";
import { useText } from "../../kit/i18n/context";
import { useSearchParams } from "../../kit/routing";
import { useAuth } from "../context";
import { useFlow } from "../flow";
import { FormAlert, SubmitButton } from "../form";
import { focusFirstWrong } from "../form-helpers";
import { Page } from "../frame/Page";
import { Link } from "../router";
import type { CallResult } from "../request";
import { useRequest, useWait } from "../request";
import { twoFactorText } from "../text/twoFactor";
import { NotFound } from "./NotFound";
import type { TwoFactorMethod } from "../twoFactor";
import { CODE_LENGTH, methodsFor } from "../twoFactor";

/** A verification's answer, as `true` once it passed: the page reads only that. */
function passed<TError>(
  result: CallResult<object, TError>,
): CallResult<true, TError> {
  return result.ok ? { ok: true, status: result.status, data: true } : result;
}

/** See the module comment. */
export function TwoFactor() {
  const { config, api } = useAuth();
  const flow = useFlow();
  const params = useSearchParams();
  const t = useText(twoFactorText);
  const methods = methodsFor(
    config.description.twoFactor,
    params.get("methods"),
  );
  const [method, setMethod] = useState<TwoFactorMethod>(methods[0]!);
  const [code, setCode] = useState("");
  const [trust, setTrust] = useState(false);
  const [sent, setSent] = useState(false);
  const [wrong, setWrong] = useState<string | undefined>();
  const [confirmed, setConfirmed] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const trustOffered = config.twoFactor.trustDevice;
  const trustDevice = trustOffered && trust ? true : undefined;

  const verify = useRequest((signal, how: TwoFactorMethod, value: string) =>
    how === "totp"
      ? api
          .post("/two-factor/verify-totp", {
            body: { code: value, trustDevice },
            signal,
          })
          .then(passed)
      : how === "otp"
        ? api
            .post("/two-factor/verify-otp", {
              body: { code: value, trustDevice },
              signal,
            })
            .then(passed)
        : api
            .post("/two-factor/verify-backup-code", {
              body: { code: value, trustDevice },
              signal,
            })
            .then(passed),
  );
  const send = useRequest((signal) =>
    api.post("/two-factor/send-otp", { body: { trustDevice }, signal }),
  );
  const wait = useWait(verify.problem ?? send.problem);

  if (!config.description.twoFactor.enabled) return <NotFound />;

  const submit = async (value: string) => {
    const entered = value.trim();
    const problem =
      method === "backup"
        ? entered === ""
          ? t("backupRequired")
          : undefined
        : entered.length < CODE_LENGTH
          ? t("codeRequired")
          : undefined;
    setWrong(problem);
    if (problem !== undefined) {
      focusFirstWrong(form.current, ["code"]);
      return;
    }
    const answer = await verify.send(method, entered);
    if (answer === undefined) {
      setCode("");
      return;
    }
    setConfirmed(true);
    flow.leave(flow.target);
  };
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    void submit(code);
  };
  const choose = (next: TwoFactorMethod) => {
    setMethod(next);
    setCode("");
    setWrong(undefined);
    verify.clear();
    send.clear();
  };

  if (confirmed) {
    return (
      <Page
        title={t("title")}
        intro={t("goingOn")}
      />
    );
  }

  const expired =
    verify.problem?.code === "INVALID_TWO_FACTOR_COOKIE" ||
    send.problem?.code === "INVALID_TWO_FACTOR_COOKIE";
  const intro =
    method === "totp"
      ? t("totpIntro")
      : method === "backup"
        ? t("backupIntro")
        : sent
          ? t("otpSentIntro")
          : t("otpIntro");
  const others = methods.filter((other) => other !== method);
  const below =
    others.length === 0 ? undefined : (
      <nav aria-label={t("otherWays")}>
        <ul className="auth-switches">
          {others.map((other) => (
            <li key={other}>
              <button
                type="button"
                className="auth-switch"
                onClick={() => choose(other)}
              >
                {other === "totp"
                  ? t("useTotp")
                  : other === "otp"
                    ? t("useOtp")
                    : t("useBackup")}
              </button>
            </li>
          ))}
        </ul>
      </nav>
    );

  const trustBox = trustOffered && (
    <div className="auth-row">
      <Checkbox
        label={t("trust")}
        checked={trust}
        disabled={verify.busy}
        onChange={setTrust}
      />
    </div>
  );

  if (method === "otp" && !sent) {
    return (
      <Page
        title={t("title")}
        intro={intro}
        below={below}
      >
        <FormAlert problem={send.problem}>
          {expired && (
            <Link to={flow.withReturn("/sign-in")}>{t("signInAgain")}</Link>
          )}
        </FormAlert>
        <Button
          variant="primary"
          className="auth-submit"
          disabled={send.busy || wait > 0}
          aria-busy={send.busy || undefined}
          onClick={async () => {
            const answer = await send.send();
            if (answer !== undefined) setSent(true);
          }}
        >
          {t("send")}
        </Button>
      </Page>
    );
  }

  return (
    <Page
      title={t("title")}
      intro={intro}
      below={below}
    >
      <FormAlert problem={verify.problem ?? send.problem}>
        {expired && (
          <Link to={flow.withReturn("/sign-in")}>{t("signInAgain")}</Link>
        )}
      </FormAlert>
      <form
        ref={form}
        noValidate
        onSubmit={onSubmit}
      >
        {method === "backup" ? (
          <Field
            label={t("backupLabel")}
            error={wrong}
            required
          >
            <TextInput
              name="code"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              placeholder={t("backupPlaceholder")}
              value={code}
              disabled={verify.busy}
              onChange={setCode}
            />
          </Field>
        ) : (
          <Field
            label={t("codeLabel")}
            error={wrong}
            required
          >
            <CodeInput
              name="code"
              length={CODE_LENGTH}
              value={code}
              error={verify.problem ?? wrong}
              disabled={verify.busy}
              onChange={setCode}
              onComplete={(value) => void submit(value)}
            />
          </Field>
        )}
        {trustBox}
        <SubmitButton
          busy={verify.busy}
          wait={wait}
        >
          {t("submit")}
        </SubmitButton>
        {method === "otp" && (
          <Button
            className="auth-submit"
            disabled={send.busy || verify.busy || wait > 0}
            aria-busy={send.busy || undefined}
            onClick={async () => {
              setCode("");
              verify.clear();
              await send.send();
            }}
          >
            {t("resend")}
          </Button>
        )}
      </form>
    </Page>
  );
}
