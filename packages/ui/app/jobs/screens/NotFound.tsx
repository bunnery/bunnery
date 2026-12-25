import { EmptyState } from "../../kit/components/EmptyState";
import { PageHeader } from "../../kit/components/PageHeader";
import { useText } from "../../kit/i18n";
import { Link } from "../router";
import { NOT_FOUND_TEXT, START_TEXT } from "./text";

/** The 404 screen: an unknown path, or a screen this caller cannot use. */
export function NotFoundScreen() {
  const t = useText(NOT_FOUND_TEXT);
  return (
    <div
      className="screen"
      data-testid="not-found"
    >
      <PageHeader title={t("title")} />
      <EmptyState
        title={t("emptyTitle")}
        description={t("emptyDescription")}
        action={<Link to="/">{t("home")}</Link>}
      />
    </div>
  );
}

/** The start page when the caller may use no screen. */
export function NothingToShowScreen() {
  const t = useText(START_TEXT);
  return (
    <div className="screen">
      <EmptyState
        headingLevel={1}
        title={t("nothingTitle")}
        description={t("nothingDescription")}
      />
    </div>
  );
}
