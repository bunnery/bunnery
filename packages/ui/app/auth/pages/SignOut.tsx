/**
 * Sign out of this device, after a confirmation (a link a page could load
 * unseen must not sign anybody out). Then on to `afterSignOut`, or the
 * sign-in page. A visitor who is not signed in is told so, with the way to
 * sign in, rather than asked.
 */
import { useState } from "react";
import { Button } from "../../kit/components/Button";
import { revealOnLeave } from "../../kit/components/reveal";
import { useText } from "../../kit/i18n/context";
import { useAuth } from "../context";
import { useLeave } from "../flow";
import { FormAlert } from "../form";
import { useRequest } from "../request";
import { useSession } from "../session";
import { Page } from "../frame/Page";
import { Link } from "../router";
import { signOutText } from "../text/pages";

/** See the module comment. */
export function SignOut() {
  const { config, api } = useAuth();
  const leave = useLeave();
  const t = useText(signOutText);
  const [done, setDone] = useState(false);
  const session = useSession();
  const signOut = useRequest((signal) =>
    api.post("/sign-out", { body: {}, signal }),
  );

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
  // A check that failed leaves the question: signing out is still safe.
  const signedIn =
    session.state.status === "failed" || session.state.data !== null;
  if (done || !signedIn) {
    return (
      <Page
        title={t("title")}
        intro={t(done ? "done" : "notSignedIn")}
      >
        <Link
          to="/sign-in"
          className="btn btn-primary auth-submit"
        >
          {t("signIn")}
        </Link>
      </Page>
    );
  }
  return (
    <Page
      title={t("title")}
      intro={t("intro")}
    >
      <FormAlert problem={signOut.problem} />
      <Button
        variant="primary"
        className="auth-submit"
        disabled={signOut.busy}
        aria-busy={signOut.busy || undefined}
        onClick={async () => {
          const answer = await signOut.send();
          if (answer === undefined) return;
          if (config.afterSignOut === null) setDone(true);
          else leave(config.afterSignOut, "signed-out");
        }}
      >
        {t("submit")}
      </Button>
    </Page>
  );
}
