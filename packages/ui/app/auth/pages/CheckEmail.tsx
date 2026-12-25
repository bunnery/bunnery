/**
 * "Check your e-mail", after a sign-up that needs confirming, a reset
 * request or a request for a new confirmation link. Its words are the same
 * whether or not an account uses the address. "Send again" is offered for a
 * confirmation link, at most once a minute.
 */
import { useEffect, useState } from "react";
import { Button } from "../../kit/components/Button";
import { useText } from "../../kit/i18n/context";
import { useSearchParams } from "../../kit/routing";
import { useAuth } from "../context";
import { useFlow } from "../flow";
import { FormAlert } from "../form";
import { useRequest, useWait } from "../request";
import { isEmail } from "../form-helpers";
import { Page } from "../frame/Page";
import { Link } from "../router";
import { formText } from "../text/form";
import { checkEmailText } from "../text/pages";

/** The least time between two resends, in seconds. */
const RESEND_EVERY = 60;

/** See the module comment. */
export function CheckEmail() {
  const { config, api } = useAuth();
  const flow = useFlow();
  const params = useSearchParams();
  const t = useText(checkEmailText);
  const form = useText(formText);
  const reason = params.get("reason");
  const raw = params.get("email") ?? "";
  const email = isEmail(raw) ? raw : null;
  const [sentAt, setSentAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const resend = useRequest((signal, to: string) =>
    api.post("/send-verification-email", {
      body: {
        email: to,
        callbackURL: flow.absolute(flow.withReturn("/verify-email")),
      },
      signal,
    }),
  );
  const limited = useWait(resend.problem);
  // Counts the minute down after a send, and stops with the page.
  useEffect(() => {
    if (sentAt === null) return;
    const timer = setInterval(() => {
      const tick = Date.now();
      setNow(tick);
      if (tick - sentAt >= RESEND_EVERY * 1000) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [sentAt]);
  const left =
    sentAt === null
      ? 0
      : Math.max(0, RESEND_EVERY - Math.floor((now - sentAt) / 1000));
  const wait = Math.max(left, limited);

  const intro =
    email === null
      ? t("general")
      : reason === "reset"
        ? t("reset", { email })
        : reason === "magic-link"
          ? t("magicLink", { email })
          : reason === "sign-up"
            ? t("signUp", { email })
            : t("verify", { email });
  const canResend =
    email !== null &&
    reason !== "reset" &&
    reason !== "magic-link" &&
    config.description.emailVerification.resend;

  return (
    <Page
      title={t("title")}
      intro={intro}
      below={
        <p>
          <Link to={flow.withReturn("/sign-in")}>{t("backToSignIn")}</Link>
        </p>
      }
    >
      <p className="auth-note">{t("notArrived")}</p>
      {canResend && (
        <>
          <FormAlert problem={resend.problem} />
          {sentAt !== null && resend.problem === null && (
            <p
              className="auth-note"
              role="status"
            >
              {form("sentAgain")}
            </p>
          )}
          <Button
            className="auth-submit"
            disabled={resend.busy || wait > 0}
            aria-busy={resend.busy || undefined}
            onClick={async () => {
              const sent = await resend.send(email);
              if (sent === undefined) return;
              const at = Date.now();
              setSentAt(at);
              setNow(at);
            }}
          >
            {resend.busy
              ? form("working")
              : wait > 0
                ? form("wait", { seconds: wait })
                : form("sendAgain")}
          </Button>
        </>
      )}
    </Page>
  );
}
