/**
 * The step-up page (#937): `<basePath>/step-up`, opened in a popup when the
 * API answers a change `401 step_up_required`. It confirms the signed-in
 * operator again over the step-up handler's routes (`handler.ts`): the
 * password, then a code from an authenticator app. When that is done it
 * posts `{ type: "bun-security:step-up", ok: true }` to the window that
 * opened it, at this page's own origin, and closes; the opener retries the
 * change. It posts `ok: false` only when the step-up cannot be completed
 * here: no session in this browser, or no second factor set up.
 *
 * No app frame: no nav, no `/meta`, no live stream. The kit's frame classes
 * (`.app`, `.app-main`, `.screen`) place it, so the `layout` option applies.
 */
import type { FormEvent, ReactNode } from "react";
import type { StepUpClient, StepUpState } from "./handler";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "../../../kit/components/Button";
import { Field } from "../../../kit/components/Field";
import { Spinner } from "../../../kit/components/Spinner";
import { TextInput } from "../../../kit/components/inputs";
import { getText, useText } from "../../../kit/i18n";
import { STEP_UP_MESSAGE_TYPE } from "../../stepUpState";
import { StepUpFailure } from "./handler";
import { codeOf, outcomeOf, STEP_UP_TEXT } from "./words";

/** The signed-in address, in bold. */
function strongTag(children: ReactNode): ReactNode {
  return <strong>{children}</strong>;
}

/** The window calls the page makes (tests pass a fake). */
export interface StepUpPageWindow {
  /** The window that opened this one, or `null`. */
  readonly opener: {
    /** Posts the outcome. */
    postMessage: (message: unknown, targetOrigin: string) => void;
  } | null;
  /** Closes this window. */
  readonly close: () => void;
  /** This page's origin: the only one the outcome is posted to. */
  readonly location: { readonly origin: string };
}

/** Props of {@link StepUpPage}. */
export interface StepUpPageProps {
  /** The step-up handler's routes. */
  client: StepUpClient;
  /** The window. Default the page's own. */
  win?: StepUpPageWindow;
}

/** Where the page stands. */
type Phase =
  | {
      /** Reading `GET /state`. */
      kind: "loading";
    }
  | {
      /** `GET /state` failed in a way a retry may fix. */
      kind: "unavailable";
      /** What went wrong, in words. */
      message: string;
    }
  | {
      /** Asking for the password. */
      kind: "password";
      /** Who is signed in. */
      state: StepUpState;
      /** Why the form is shown again, or `null` the first time. */
      message: string | null;
    }
  | {
      /** Asking for the authenticator code. */
      kind: "code";
      /** Who is signed in. */
      state: StepUpState;
      /** Why the form is shown again, or `null` the first time. */
      message: string | null;
    }
  | {
      /** It cannot be completed here: `ok: false` was posted. */
      kind: "ended";
      /** Why, in words. */
      message: string;
    }
  | {
      /** Confirmed: `ok: true` was posted, or there was no opener. */
      kind: "done";
      /** Whether a window opened this one (it was told, and this one closes). */
      told: boolean;
    };

/** See the module's description. */
export function StepUpPage({ client, win = window }: StepUpPageProps) {
  const t = useText(STEP_UP_TEXT);
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  /** Aborted on unmount: no answer lands on an unmounted page. */
  const aborts = useRef(new Set<AbortController>());
  /** The outcome is posted once, whatever re-renders. */
  const posted = useRef(false);

  const post = useCallback(
    (ok: boolean) => {
      if (posted.current) return;
      posted.current = true;
      win.opener?.postMessage(
        { type: STEP_UP_MESSAGE_TYPE, ok },
        win.location.origin,
      );
    },
    [win],
  );

  const signal = () => {
    const controller = new AbortController();
    aborts.current.add(controller);
    return controller;
  };

  useEffect(() => {
    const controllers = aborts.current;
    return () => {
      for (const controller of controllers) controller.abort();
      controllers.clear();
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    client
      .state(controller.signal)
      .then((state) => {
        setPhase({ kind: "password", state, message: null });
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted) return;
        if (
          failure instanceof StepUpFailure &&
          failure.code === "UNAUTHORIZED"
        ) {
          post(false);
          setPhase({
            kind: "ended",
            message: getText(STEP_UP_TEXT)("noSession"),
          });
          return;
        }
        const outcome = outcomeOf(failure);
        setPhase({ kind: "unavailable", message: outcome.message });
      });
    return () => controller.abort();
  }, [client, attempt, post]);

  const finish = () => {
    const told = win.opener !== null;
    post(true);
    setPhase({ kind: "done", told });
    if (told) win.close();
  };

  const fail = (failure: unknown, state: StepUpState) => {
    const outcome = outcomeOf(failure);
    if (outcome.to === "ended") {
      post(false);
      setPhase({ kind: "ended", message: outcome.message });
    } else if (outcome.to === "password") {
      setCode("");
      setPhase({ kind: "password", state, message: outcome.message });
    } else {
      setPhase((current) =>
        current.kind === "password" || current.kind === "code"
          ? { ...current, message: outcome.message }
          : current,
      );
    }
  };

  const submitPassword = async (event: FormEvent, state: StepUpState) => {
    event.preventDefault();
    if (busy || password === "") return;
    setBusy(true);
    const controller = signal();
    try {
      const result = await client.password(password, controller.signal);
      setPassword("");
      if ("ok" in result && result.ok === true) {
        finish();
      } else if ("next" in result && result.next === "totp") {
        setCode("");
        setPhase({ kind: "code", state, message: null });
      } else {
        fail(new StepUpFailure("unexpected answer", 200, null, null), state);
      }
    } catch (failure) {
      if (controller.signal.aborted) return;
      setPassword("");
      fail(failure, state);
    } finally {
      aborts.current.delete(controller);
      if (!controller.signal.aborted) setBusy(false);
    }
  };

  const submitCode = async (event: FormEvent, state: StepUpState) => {
    event.preventDefault();
    const typed = codeOf(code);
    if (busy || typed === "") return;
    setBusy(true);
    const controller = signal();
    try {
      await client.totp(typed, controller.signal);
      finish();
    } catch (failure) {
      if (controller.signal.aborted) return;
      setCode("");
      fail(failure, state);
    } finally {
      aborts.current.delete(controller);
      if (!controller.signal.aborted) setBusy(false);
    }
  };

  const cancel = (
    <Button
      type="button"
      variant="ghost"
      onClick={() => win.close()}
      data-testid="step-up-cancel"
    >
      {t("cancel")}
    </Button>
  );

  return (
    <div
      className="app step-up-page"
      data-shell="none"
      data-testid="step-up"
      data-phase={phase.kind}
    >
      <div className="app-body">
        <main className="app-main">
          <div className="screen screen--narrow">
            <h1 className="screen-title">{t("title")}</h1>
            {phase.kind === "loading" ? (
              <Spinner
                label={t("checking")}
                showLabel
              />
            ) : null}
            {phase.kind === "unavailable" ? (
              <>
                <p
                  className="step-up-error"
                  role="alert"
                  data-testid="step-up-message"
                >
                  {phase.message}
                </p>
                <div className="step-up-actions">
                  <Button
                    type="button"
                    variant="primary"
                    onClick={() => {
                      setPhase({ kind: "loading" });
                      setAttempt((count) => count + 1);
                    }}
                  >
                    {t("tryAgain")}
                  </Button>
                  {cancel}
                </div>
              </>
            ) : null}
            {phase.kind === "password" ? (
              <form
                className="step-up-form"
                data-testid="step-up-password-form"
                onSubmit={(event) => void submitPassword(event, phase.state)}
              >
                <p>
                  {phase.state.twoFactor ? t("intro") : t("introPasswordOnly")}
                </p>
                <p data-testid="step-up-user">
                  {t.rich("signedInAs", {
                    email: phase.state.user.email,
                    strong: strongTag,
                  })}
                </p>
                <Field
                  label={t("password")}
                  required
                >
                  <TextInput
                    type="password"
                    placeholder={t("passwordPlaceholder")}
                    value={password}
                    onChange={setPassword}
                    autoComplete="current-password"
                    autoFocus
                    data-testid="step-up-password"
                  />
                </Field>
                {phase.message === null ? null : (
                  <p
                    className="step-up-error"
                    role="alert"
                    data-testid="step-up-message"
                  >
                    {phase.message}
                  </p>
                )}
                <div className="step-up-actions">
                  <Button
                    type="submit"
                    variant="primary"
                    disabled={busy || password === ""}
                  >
                    {t("continue")}
                  </Button>
                  {cancel}
                </div>
              </form>
            ) : null}
            {phase.kind === "code" ? (
              <form
                className="step-up-form"
                data-testid="step-up-code-form"
                onSubmit={(event) => void submitCode(event, phase.state)}
              >
                <p>{t("codePrompt")}</p>
                <Field
                  label={t("code")}
                  required
                >
                  <TextInput
                    placeholder="123456"
                    value={code}
                    onChange={setCode}
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    autoFocus
                    data-testid="step-up-code"
                  />
                </Field>
                {phase.message === null ? null : (
                  <p
                    className="step-up-error"
                    role="alert"
                    data-testid="step-up-message"
                  >
                    {phase.message}
                  </p>
                )}
                <div className="step-up-actions">
                  <Button
                    type="submit"
                    variant="primary"
                    disabled={busy || codeOf(code) === ""}
                  >
                    {t("confirm")}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      setCode("");
                      setPhase({
                        kind: "password",
                        state: phase.state,
                        message: null,
                      });
                    }}
                    data-testid="step-up-start-again"
                  >
                    {t("startAgainButton")}
                  </Button>
                  {cancel}
                </div>
              </form>
            ) : null}
            {phase.kind === "ended" ? (
              <>
                <p
                  className="step-up-error"
                  role="alert"
                  data-testid="step-up-message"
                >
                  {phase.message}
                </p>
                <div className="step-up-actions">
                  <Button
                    type="button"
                    variant="primary"
                    onClick={() => win.close()}
                  >
                    {t("close")}
                  </Button>
                </div>
              </>
            ) : null}
            {phase.kind === "done" ? (
              <p
                role="status"
                data-testid="step-up-message"
              >
                {phase.told ? t("confirmed") : t("confirmedNoOpener")}
              </p>
            ) : null}
          </div>
        </main>
      </div>
    </div>
  );
}
