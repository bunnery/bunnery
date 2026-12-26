/**
 * For a change (or a list) that needs a recent sign-in: a link to "Confirm
 * it's you" (with a step-up handler, for a session too old) or to sign in
 * again, coming back to this page after.
 */
import type { AuthProblem } from "../errors";
import { useText } from "../../kit/i18n/context";
import { useLocation } from "../../kit/routing";
import { confirmsFor, needsFresh } from "../confirm";
import { useAuth } from "../context";
import { Link } from "../router";
import { securityText } from "../text/account";
import { STEP_UP_TEXT } from "../../kit/stepUp/words";

/** Props of {@link FreshLink}. */
export interface FreshLinkProps {
  /** The problem a change answered, or `null`. */
  problem: AuthProblem | null;
  /** Its class: a plain link by default; `"btn btn-primary auth-submit"` where it is the page's one way on. */
  className?: string;
}

/** See the module comment: nothing for any other problem. */
export function FreshLink({ problem, className }: FreshLinkProps) {
  const { config } = useAuth();
  const t = useText(securityText);
  const words = useText(STEP_UP_TEXT);
  const location = useLocation();
  if (problem?.code == null || !needsFresh(problem.code)) return null;
  const confirm = confirmsFor(config, problem.code);
  return (
    <Link
      className={className}
      to={`${confirm ? "/confirm" : "/sign-in"}?${new URLSearchParams({
        [config.returnParam]: `${config.basePath}${location.path ?? "/account/security"}`,
      }).toString()}`}
    >
      {confirm ? words("title") : t("signInAgain")}
    </Link>
  );
}
