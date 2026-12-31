/**
 * The step-up page (#937): it confirms the signed-in person again over the
 * step-up handler's routes (`handler.ts`): the password, then a code from an
 * authenticator app. It has two homes: the security UI's
 * `<basePath>/step-up`, and the sign-in pages' `<basePath>/confirm`.
 *
 * - **In a popup** (`mode.kind: "popup"`), opened when an API answers a
 *   change `401 step_up_required`: when that is done it posts
 *   `{ type: "bun-security:step-up", ok: true }` to the window that opened it,
 *   at this page's own origin, and closes; the opener retries the change. It
 *   posts `ok: false` only when the step-up cannot be completed here: no
 *   session in this browser, or no second factor set up.
 * - **In place** (`mode.kind: "inline"`), opened instead of a page that
 *   needs a recent sign-in: when that is done it calls `onConfirmed`, and
 *   "Go back" calls `onLeave`. A browser with no session calls
 *   `onSignedOut`.
 *
 * {@link StepUpBody} is the page without a frame, for a UI that draws its
 * own; {@link StepUpPage} is the security UI's, in the kit's frame classes
 * (`.app`, `.app-main`, `.screen`), so the `layout` option applies.
 */
import type { FormEvent, ReactNode } from "react";
import type { StepUpClient, StepUpState } from "./handler";
import type { StepUpPageWindow } from "./message";
import { readError } from "@bunnery/contract";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "../components/Button";
import { Field } from "../components/Field";
import { revealOnLeave } from "../components/reveal";
import { TextInput } from "../components/inputs";
import { getText, useText } from "../i18n";
import { postStepUpOutcome } from "./message";
import { StepUpFailure } from "./handler";
import { codeOf, outcomeOf, STEP_UP_TEXT } from "./words";

export type { StepUpPageWindow } from "./message";

/** The signed-in address, in bold. */
function strongTag(children: ReactNode): ReactNode {
  return <strong>{children}</strong>;
}

/** Where the page is open, and what it does when it ends. */
export type StepUpMode =
  | {
      /** Opened by another window, which is told the outcome. */
      kind: "popup";
      /** The window. Default the page's own. */
      win?: StepUpPageWindow;
    }
  | {
      /** Opened in place of a page that needs a recent sign-in. */
      kind: "inline";
      /** Confirmed: go back to that page. */
      onConfirmed: () => void;
      /** "Go back" without confirming. */
      onLeave: () => void;
      /** Nobody is signed in in this browser. */
      onSignedOut: () => void;
    };

/** Where the page stands, for a frame's `data-phase`. */
export type StepUpPhase =
  "loading" | "unavailable" | "password" | "code" | "ended" | "done";

/** Props of {@link StepUpBody}. */
export interface StepUpBodyProps {
  /** The step-up handler's routes. */
  client: StepUpClient;
  /** Where the page is open. Default a popup in the page's own window. */
  mode?: StepUpMode;
  /** Draws the frame around the page's content, given where it stands. Default a plain `div`. */
  renderFrame?: (content: ReactNode, phase: StepUpPhase) => ReactNode;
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

/** The page's own window, for the popup mode's default. */
const OWN_WINDOW: StepUpMode = { kind: "popup" };

/** The default frame: the content in a plain `div`. */
function plainFrame(content: ReactNode, phase: StepUpPhase): ReactNode {
  return (
    <div
      className="step-up-body"
      data-testid="step-up-body"
      data-phase={phase}
    >
      {content}
    </div>
  );
}

/** The step-up page without a frame: its heading is the frame's. See the module's description. */
export function StepUpBody({
  client,
  mode = OWN_WINDOW,
  renderFrame = plainFrame,
}: StepUpBodyProps) {
  const t = useText(STEP_UP_TEXT);
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  /** Aborted on unmount: no answer lands on an unmounted page. */
  const aborts = useRef(new Set<AbortController>());
  /** The outcome is told once, whatever re-renders. */
  const posted = useRef(false);
  /** The mode as last rendered, read by the callbacks without re-running the first read. */
  const current = useRef(mode);
  current.current = mode;

  /** Tells the outcome once: to the opener in a popup; in place, `ok: false` for no session only. */
  const post = useCallback((ok: boolean, signedOut = false) => {
    if (posted.current) return;
    posted.current = true;
    const now = current.current;
    if (now.kind === "popup") postStepUpOutcome(now.win ?? window, ok);
    else if (ok) now.onConfirmed();
    else if (signedOut) now.onSignedOut();
  }, []);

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
          post(false, true);
          setPhase({
            kind: "ended",
            message: getText(STEP_UP_TEXT)(
              current.current.kind === "inline"
                ? "noSessionInline"
                : "noSession",
            ),
          });
          return;
        }
        const outcome = outcomeOf(readError(failure));
        setPhase({ kind: "unavailable", message: outcome.message });
      });
    return () => controller.abort();
  }, [client, attempt, post]);

  const close = () => {
    const now = current.current;
    if (now.kind === "popup") (now.win ?? window).close();
    else now.onLeave();
  };

  const finish = () => {
    const now = current.current;
    const told = now.kind === "popup" && (now.win ?? window).opener !== null;
    post(true);
    setPhase({ kind: "done", told });
    if (told) close();
  };

  const fail = (failure: Error, state: StepUpState) => {
    const outcome = outcomeOf(failure);
    if (outcome.to === "ended") {
      const signedOut =
        failure instanceof StepUpFailure && failure.code === "UNAUTHORIZED";
      post(false, signedOut);
      setPhase({
        kind: "ended",
        message:
          signedOut && current.current.kind === "inline"
            ? getText(STEP_UP_TEXT)("noSessionInline")
            : outcome.message,
      });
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
      fail(readError(failure), state);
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
      fail(readError(failure), state);
    } finally {
      aborts.current.delete(controller);
      if (!controller.signal.aborted) setBusy(false);
    }
  };

  const inline = mode.kind === "inline";
  const cancel = (
    <Button
      type="button"
      variant="ghost"
      onClick={close}
      data-testid="step-up-cancel"
    >
      {inline ? t("back") : t("cancel")}
    </Button>
  );

  return renderFrame(
    phase.kind === "loading" ? (
      // The password step's shape while the handler says who is signed in,
      // so the form takes the skeleton's place without a jump (and fades
      // in over it, `revealOnLeave`).
      <div
        ref={revealOnLeave}
        className="step-up-skeleton"
        role="status"
        aria-busy="true"
      >
        <span className="visually-hidden">{t("checking")}</span>
      </div>
    ) : (
      // Each step fades in as it replaces the one before; the key makes it a
      // new element per step, so the fade runs once per change of step.
      <div
        key={phase.kind}
        className="step-up-phase"
        data-enter=""
      >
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
            <p>{phase.state.twoFactor ? t("intro") : t("introPasswordOnly")}</p>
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
                aria-busy={busy || undefined}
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
                aria-busy={busy || undefined}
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
                onClick={close}
              >
                {inline ? t("back") : t("close")}
              </Button>
            </div>
          </>
        ) : null}
        {phase.kind === "done" && !inline ? (
          <p
            role="status"
            data-testid="step-up-message"
          >
            {phase.told ? t("confirmed") : t("confirmedNoOpener")}
          </p>
        ) : null}
      </div>
    ),
    phase.kind,
  );
}

/** The security UI's step-up page: {@link StepUpBody} as a popup, in the kit's frame. */
export function StepUpPage({ client, win }: StepUpPageProps) {
  const t = useText(STEP_UP_TEXT);
  const mode = useStepUpPopup(win);
  return (
    <StepUpBody
      client={client}
      mode={mode}
      renderFrame={(content, phase) => (
        <div
          className="app step-up-page"
          data-shell="none"
          data-testid="step-up"
          data-phase={phase}
        >
          <div className="app-body">
            <main className="app-main">
              <div className="screen screen--narrow">
                <h1 className="screen-title">{t("title")}</h1>
                {content}
              </div>
            </main>
          </div>
        </div>
      )}
    />
  );
}

/** A popup mode over `win`, the same object from render to render. */
function useStepUpPopup(win: StepUpPageWindow | undefined): StepUpMode {
  const [mode] = useState<StepUpMode>(() =>
    win === undefined ? OWN_WINDOW : { kind: "popup", win },
  );
  return mode;
}
