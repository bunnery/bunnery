/** A path under the pages' base that is not one of them. */
import { useText } from "../../kit/i18n/context";
import { Link } from "../router";
import { Page } from "../frame/Page";
import { frameText } from "../text/frame";

/** The not-found page, with the way to sign in. */
export function NotFound() {
  const t = useText(frameText);
  return (
    <Page
      title={t("notFoundTitle")}
      intro={t("notFoundBody")}
    >
      <Link
        to="/sign-in"
        className="btn btn-primary auth-submit"
      >
        {t("goToSignIn")}
      </Link>
    </Page>
  );
}
