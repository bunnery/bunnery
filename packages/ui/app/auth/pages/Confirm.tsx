/**
 * "Confirm it's you" (`/confirm`): the kit's step-up page in the card frame,
 * over the step-up handler the `stepUp` option names, in place of a page
 * (with `returnTo`) or as a popup (without). Which view and which mode is
 * decided in `../confirm.ts`; this page draws them.
 */
import type { ReactNode } from "react";
import type { StepUpFetch } from "../../kit/stepUp/handler";
import type { StepUpMode, StepUpPhase } from "../../kit/stepUp/StepUpPage";
import type { ConfirmCheck, ConfirmMode } from "../confirm";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "../../kit/components/Button";
import { revealOnLeave } from "../../kit/components/reveal";
import { useText } from "../../kit/i18n/context";
import { useNavigate } from "../../kit/routing";
import { stepUpClient } from "../../kit/stepUp/handler";
import { postStepUpOutcome } from "../../kit/stepUp/message";
import { StepUpBody } from "../../kit/stepUp/StepUpPage";
import { STEP_UP_TEXT } from "../../kit/stepUp/words";
import { confirmModeOf, confirmViewOf } from "../confirm";
import { useAuth } from "../context";
import { useFlow, useLeave } from "../flow";
import { FormAlert } from "../form";
import { Page } from "../frame/Page";
import { useRequest } from "../request";
import { confirmText } from "../text/confirm";
import { useCall } from "../useCall";

/** The check's answer before it settles. */
const UNKNOWN: ConfirmCheck = { signedIn: null, password: null };

/** The step-up client's fetch over the pages' transport (a host's or a test's), else the global one. */
function transportOf(
  fetch: ((request: Request) => Promise<Response>) | undefined,
): StepUpFetch | undefined {
  if (fetch === undefined) return undefined;
  return (input, init) =>
    fetch(new Request(new URL(input, location.origin), init));
}

/**
 * Going back to the page that sent the person here: a page of these pages in
 * place; anything else (or `afterSignIn`, with none) the way the pages leave
 * once signed in (a page load, or the host's callback).
 */
function useBack(kept: string | null): () => void {
  const { config } = useAuth();
  const navigate = useNavigate();
  const leave = useLeave();
  return useCallback(() => {
    const target = kept ?? config.afterSignIn;
    const base = config.basePath;
    if (target === base || target.startsWith(`${base}/`)) {
      navigate(target.slice(base.length) || "/");
    } else {
      leave(target, "signed-in");
    }
  }, [config, navigate, leave, kept]);
}

/** See the module comment. */
export function Confirm() {
  const { config, api, fetch, single = false } = useAuth();
  const flow = useFlow();
  const words = useText(STEP_UP_TEXT);
  const mode = confirmModeOf(flow.kept, single);
  const endpoint = config.stepUp?.endpoint ?? null;
  const [signedOut, setSignedOut] = useState(false);
  const back = useBack(flow.kept);

  const check = useCall(
    async (signal): Promise<ConfirmCheck> => {
      const session = await api.get("/get-session", { signal });
      if (!session.ok && session.status !== 401) return UNKNOWN;
      const signedIn = session.ok && session.data != null;
      if (!signedIn || endpoint === null) return { signedIn, password: null };
      const accounts = await api.get("/list-accounts", { signal });
      return {
        signedIn,
        password: accounts.ok
          ? accounts.data.some((account) => account.providerId === "credential")
          : null,
      };
    },
    { immediate: [] },
  );
  const settled =
    check.state.status === "done" || check.state.status === "failed";
  const read = check.state.status === "done" ? check.state.data : UNKNOWN;
  const view = signedOut ? "signInAgain" : confirmViewOf(config, read, settled);

  const client = useMemo(
    () =>
      endpoint === null ? null : stepUpClient(endpoint, transportOf(fetch)),
    [endpoint, fetch],
  );
  const stepUpMode = useMemo<StepUpMode>(
    () =>
      mode === "popup"
        ? { kind: "popup" }
        : {
            kind: "inline",
            onConfirmed: back,
            onLeave: back,
            onSignedOut: () => setSignedOut(true),
          },
    [mode, back],
  );

  if (view === "checking") {
    return (
      <Page title={words("title")}>
        {/* The step-up page's own loading shape, so it takes over without a jump. */}
        <div
          ref={revealOnLeave}
          className="step-up-skeleton"
          role="status"
          aria-busy="true"
        >
          <span className="visually-hidden">{words("checking")}</span>
        </div>
      </Page>
    );
  }
  if (view === "stepUp" && client !== null) {
    return (
      <StepUpBody
        client={client}
        mode={stepUpMode}
        renderFrame={(content: ReactNode, phase: StepUpPhase) => (
          <Page title={words("title")}>
            <div
              className="auth-confirm"
              data-testid="confirm"
              data-mode={mode}
              data-phase={phase}
            >
              {content}
            </div>
          </Page>
        )}
      />
    );
  }
  return (
    <SignInAgain
      mode={mode}
      noPassword={view === "noPassword"}
      signedIn={read.signedIn !== false && !signedOut}
      back={mode === "inline" ? back : null}
    />
  );
}

/** Props of {@link SignInAgain}. */
interface SignInAgainProps {
  /** Where the page is open. */
  mode: ConfirmMode;
  /** Whether the account signs in without a password. */
  noPassword: boolean;
  /** Whether someone may be signed in, so signing in again signs them out first. */
  signedIn: boolean;
  /** Back to the page that sent the person here, or `null` with none. */
  back: (() => void) | null;
}

/**
 * When these pages can't confirm with a password: in place, sign out and
 * sign in again, coming back after (a fresh session); in a popup, tell the
 * window that opened it (`ok: false`) and say what to do there.
 */
function SignInAgain({ mode, noPassword, signedIn, back }: SignInAgainProps) {
  const { api } = useAuth();
  const flow = useFlow();
  const navigate = useNavigate();
  const words = useText(STEP_UP_TEXT);
  const t = useText(confirmText);
  const told = useRef(false);
  const signOut = useRequest((signal) =>
    api.post("/sign-out", { body: {}, signal }),
  );

  useEffect(() => {
    if (mode !== "popup" || told.current) return;
    told.current = true;
    postStepUpOutcome(window, false);
  }, [mode]);

  if (mode === "popup") {
    return (
      <Page
        title={words("title")}
        intro={t(noPassword ? "noPasswordPopup" : "signInAgainPopup")}
      >
        <div
          className="auth-confirm"
          data-testid="confirm"
          data-mode="popup"
          data-phase="ended"
        >
          <Button
            variant="primary"
            className="auth-submit"
            onClick={() => window.close()}
          >
            {words("close")}
          </Button>
        </div>
      </Page>
    );
  }
  return (
    <Page
      title={words("title")}
      intro={t(noPassword ? "noPassword" : "signInAgainIntro")}
      below={
        back === null || flow.kept === null ? undefined : (
          <p>
            <a
              href={flow.kept}
              onClick={(event) => {
                event.preventDefault();
                back();
              }}
            >
              {words("back")}
            </a>
          </p>
        )
      }
    >
      <div
        className="auth-confirm"
        data-testid="confirm"
        data-mode="inline"
        data-phase="sign-in-again"
      >
        <FormAlert problem={signOut.problem} />
        <Button
          variant="primary"
          className="auth-submit"
          disabled={signOut.busy}
          aria-busy={signOut.busy || undefined}
          onClick={async () => {
            if (signedIn) {
              const answer = await signOut.send();
              if (answer === undefined) return;
            }
            navigate(flow.withReturn("/sign-in"));
          }}
        >
          {t("signInAgain")}
        </Button>
      </div>
    </Page>
  );
}
