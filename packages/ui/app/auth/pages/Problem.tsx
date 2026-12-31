/**
 * Where better-auth sends a sign-in that went wrong on its side (its
 * `onAPIError.errorURL`, `?error=<code>`): what happened, in words, and the
 * way back. The code is shown too, for a support request.
 */
import { useText } from "../../kit/i18n/context";
import { useSearchParams } from "../../kit/routing";
import { useFlow } from "../flow";
import { Page } from "../frame/Page";
import { Link } from "../router";
import { problemText } from "../text/pages";

/** A code as better-auth writes it: letters, digits, `_`, `-` and `'`, at most 64. */
const CODE = /^[\w'-]{1,64}$/;

/** The codes the page has words for. */
const KNOWN = [
  "state_mismatch",
  "please_restart_the_process",
  "account_not_linked",
  "email_doesnt_match",
  "unable_to_link_account",
  "internal_server_error",
] as const;

/** Whether the page has words for `code`. */
function isKnown(code: string): code is (typeof KNOWN)[number] {
  return KNOWN.some((known) => known === code);
}

/** See the module comment. */
export function Problem() {
  const flow = useFlow();
  const params = useSearchParams();
  const t = useText(problemText);
  const raw = params.get("error") ?? "";
  const code = CODE.test(raw) ? raw : null;
  const known = code?.toLowerCase().replaceAll("'", "") ?? "";
  const intro = isKnown(known) ? t(known) : t("intro");
  return (
    <Page
      title={t("title")}
      intro={intro}
    >
      {code !== null && <p className="auth-note">{t("codeIs", { code })}</p>}
      <Link
        to={flow.withReturn("/sign-in")}
        className="btn btn-primary auth-submit"
      >
        {t("signIn")}
      </Link>
    </Page>
  );
}
