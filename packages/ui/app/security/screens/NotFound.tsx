/** A path under the mount that is no screen. */
import type { ReactNode } from "react";
import { PageHeader } from "../../kit/components/PageHeader";
import { useText } from "../../kit/i18n";
import { Link } from "../router";
import { NOT_FOUND_TEXT } from "./text";

/** The link to the start page. */
function homeLink(children: ReactNode): ReactNode {
  return <Link to="/">{children}</Link>;
}

/** See the module's description. */
export function NotFound() {
  const t = useText(NOT_FOUND_TEXT);
  return (
    <div
      className="screen"
      data-testid="not-found"
    >
      <PageHeader title={t("title")} />
      <p>{t.rich("body", { link: homeLink })}</p>
    </div>
  );
}
