/**
 * Two-factor sign-in on the signed-in account (`/account/two-factor`): set
 * up an authenticator app, make new backup codes, or turn it off. Each
 * change asks for the password first, as better-auth does. Setup shows the
 * QR code and the same key as text, grouped in fours, checks a first code
 * (which turns it on), then shows the backup codes once, with Copy and
 * Download, and leaves only once the person says they saved them (the
 * browser asks too, while they have not). Loaded on demand: the QR encoder
 * is in this page's chunk alone.
 */
import type { FormEvent } from "react";
import { useEffect, useRef, useState } from "react";
import { Button } from "../../kit/components/Button";
import { CodeInput } from "../../kit/components/CodeInput";
import { copyText } from "../../kit/components/copy";
import { Field } from "../../kit/components/Field";
import { Checkbox } from "../../kit/components/inputs";
import { PasswordInput } from "../../kit/components/PasswordInput";
import { QrCode } from "../../kit/components/QrCode";
import { revealOnLeave } from "../../kit/components/reveal";
import { useText } from "../../kit/i18n/context";
import { useAuth } from "../context";
import { leaveFor, useFlow } from "../flow";
import { FormAlert, SubmitButton } from "../form";
import { focusFirstWrong } from "../form-helpers";
import { Page } from "../frame/Page";
import { Link } from "../router";
import { useRequest, useWait } from "../request";
import { useSession } from "../session";
import { twoFactorSetupText } from "../text/twoFactor";
import { NotFound } from "./NotFound";
import { CODE_LENGTH, groupedSecret } from "../twoFactor";

/** What the password is asked for. */
type Change = "enable" | "codes" | "disable";

/** Where the page is. */
type Step =
  | { readonly at: "overview" }
  | { readonly at: "password"; readonly change: Change }
  | {
      readonly at: "scan";
      readonly uri: string;
      readonly codes: readonly string[];
    }
  | { readonly at: "codes"; readonly codes: readonly string[] }
  | { readonly at: "off" };

/** See the module comment. */
export function TwoFactorSetup() {
  const { config, api } = useAuth();
  const flow = useFlow();
  const t = useText(twoFactorSetupText);
  const session = useSession();
  const [step, setStep] = useState<Step>({ at: "overview" });
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [wrong, setWrong] = useState<string | undefined>();
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState<"idle" | "copied" | "failed">("idle");
  const form = useRef<HTMLFormElement>(null);

  const enable = useRequest((signal, secret: string) =>
    api.post("/two-factor/enable", { body: { password: secret }, signal }),
  );
  const regenerate = useRequest((signal, secret: string) =>
    api.post("/two-factor/generate-backup-codes", {
      body: { password: secret },
      signal,
    }),
  );
  const disable = useRequest((signal, secret: string) =>
    api.post("/two-factor/disable", { body: { password: secret }, signal }),
  );
  const verify = useRequest((signal, value: string) =>
    api.post("/two-factor/verify-totp", { body: { code: value }, signal }),
  );
  const passwordRequest =
    step.at === "password"
      ? step.change === "enable"
        ? enable
        : step.change === "codes"
          ? regenerate
          : disable
      : enable;
  const wait = useWait(passwordRequest.problem ?? verify.problem);

  // The codes show once: leaving before saying they were saved asks first.
  const unsaved = step.at === "codes" && !saved;
  useEffect(() => {
    if (!unsaved) return;
    const ask = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    addEventListener("beforeunload", ask);
    return () => removeEventListener("beforeunload", ask);
  }, [unsaved]);

  if (!config.description.twoFactor.enabled) return <NotFound />;

  if (session.state.status === "idle" || session.state.status === "running") {
    return (
      <Page title={t("title")}>
        <span
          ref={revealOnLeave}
          className="auth-skeleton auth-skeleton-button"
          role="status"
        >
          <span className="visually-hidden">{t("checking")}</span>
        </span>
      </Page>
    );
  }
  const user =
    session.state.status === "done" ? (session.state.data?.user ?? null) : null;
  if (user === null) {
    return (
      <Page
        title={t("title")}
        intro={t("signInFirst")}
      >
        <Link
          to={`/sign-in?${new URLSearchParams({
            [config.returnParam]: `${config.basePath}/account/two-factor`,
          }).toString()}`}
          className="btn btn-primary auth-submit"
        >
          {t("signIn")}
        </Link>
      </Page>
    );
  }
  const isOn = step.at !== "off" && user.twoFactorEnabled === true;

  const askPassword = (change: Change) => {
    setPassword("");
    setWrong(undefined);
    passwordRequest.clear();
    setStep({ at: "password", change });
  };

  const onPassword = async (event: FormEvent) => {
    event.preventDefault();
    if (step.at !== "password") return;
    if (password === "") {
      setWrong(t("passwordRequired"));
      focusFirstWrong(form.current, ["password"]);
      return;
    }
    setWrong(undefined);
    if (step.change === "enable") {
      const answer = await enable.send(password);
      if (answer?.totpURI === undefined) return;
      setCode("");
      setStep({
        at: "scan",
        uri: answer.totpURI,
        codes: answer.backupCodes ?? [],
      });
    } else if (step.change === "codes") {
      const answer = await regenerate.send(password);
      if (answer === undefined) return;
      setSaved(false);
      setStep({ at: "codes", codes: answer.backupCodes });
    } else {
      const answer = await disable.send(password);
      if (answer === undefined) return;
      setStep({ at: "off" });
    }
    setPassword("");
  };

  const onVerify = async (value: string) => {
    if (step.at !== "scan") return;
    if (value.length < CODE_LENGTH) {
      setWrong(t("codeRequired"));
      focusFirstWrong(form.current, ["code"]);
      return;
    }
    setWrong(undefined);
    const answer = await verify.send(value);
    if (answer === undefined) {
      setCode("");
      return;
    }
    if (step.codes.length === 0 || !config.description.twoFactor.backupCodes) {
      leaveFor(flow.target);
      return;
    }
    setSaved(false);
    setStep({ at: "codes", codes: step.codes });
  };

  if (step.at === "password") {
    return (
      <Page
        title={t("title")}
        intro={t("passwordIntro")}
      >
        <FormAlert problem={passwordRequest.problem} />
        <form
          ref={form}
          noValidate
          onSubmit={onPassword}
        >
          <Field
            label={t("passwordLabel")}
            error={wrong}
            required
          >
            <PasswordInput
              name="password"
              autoComplete="current-password"
              placeholder={t("passwordPlaceholder")}
              value={password}
              disabled={passwordRequest.busy}
              onChange={setPassword}
            />
          </Field>
          <div className="auth-actions">
            <SubmitButton
              busy={passwordRequest.busy}
              wait={wait}
            >
              {t("continue")}
            </SubmitButton>
            <Button
              className="auth-submit"
              disabled={passwordRequest.busy}
              onClick={() => setStep({ at: "overview" })}
            >
              {t("cancel")}
            </Button>
          </div>
        </form>
      </Page>
    );
  }

  if (step.at === "scan") {
    const secret = groupedSecret(step.uri);
    return (
      <Page title={t("scanTitle")}>
        <div className="auth-qr">
          <QrCode
            value={step.uri}
            label={t("qrLabel")}
          />
        </div>
        {secret !== null && (
          <>
            <p className="auth-hint">{t("manual")}</p>
            <p
              className="auth-secret"
              translate="no"
            >
              {secret}
            </p>
          </>
        )}
        <FormAlert problem={verify.problem} />
        <form
          ref={form}
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void onVerify(code);
          }}
        >
          <Field
            label={t("firstCodeLabel")}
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
              onComplete={(value) => void onVerify(value)}
            />
          </Field>
          <SubmitButton
            busy={verify.busy}
            wait={wait}
          >
            {t("verify")}
          </SubmitButton>
        </form>
      </Page>
    );
  }

  if (step.at === "codes") {
    const text = step.codes.join("\n");
    const download = () => {
      const name = config.brand?.name ?? location.host;
      const blob = new Blob([`${t("fileHeading", { name })}\n\n${text}\n`], {
        type: "text/plain;charset=utf-8",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = "backup-codes.txt";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 0);
    };
    return (
      <Page
        title={t("codesTitle")}
        intro={t("codesIntro")}
      >
        <ul
          className="auth-codes"
          aria-label={t("codesLabel")}
          translate="no"
        >
          {step.codes.map((backup) => (
            <li key={backup}>{backup}</li>
          ))}
        </ul>
        <div className="auth-code-actions">
          <Button
            onClick={async () =>
              setCopied((await copyText(text)) ? "copied" : "failed")
            }
          >
            {t("copy")}
          </Button>
          <Button onClick={download}>{t("download")}</Button>
        </div>
        <p
          className="auth-hint"
          aria-live="polite"
        >
          {copied === "copied"
            ? t("copied")
            : copied === "failed"
              ? t("copyFailed")
              : ""}
        </p>
        <div className="auth-row">
          <Checkbox
            label={t("saved")}
            checked={saved}
            onChange={setSaved}
          />
        </div>
        <Button
          variant="primary"
          className="auth-submit"
          disabled={!saved}
          onClick={() => leaveFor(flow.target)}
        >
          {t("done")}
        </Button>
      </Page>
    );
  }

  return (
    <Page
      title={t("title")}
      intro={
        step.at === "off" ? t("turnedOff") : isOn ? t("onIntro") : t("offIntro")
      }
    >
      <div className="auth-actions">
        {isOn ? (
          <>
            {config.description.twoFactor.backupCodes && (
              <Button
                className="auth-submit"
                onClick={() => askPassword("codes")}
              >
                {t("newCodes")}
              </Button>
            )}
            <Button
              variant="danger"
              className="auth-submit"
              onClick={() => askPassword("disable")}
            >
              {t("turnOff")}
            </Button>
          </>
        ) : (
          <Button
            variant="primary"
            className="auth-submit"
            onClick={() => askPassword("enable")}
          >
            {t("start")}
          </Button>
        )}
      </div>
    </Page>
  );
}
