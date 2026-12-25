/** The services section's two screens: the services and the groups. */
import { useText } from "../../../kit/i18n";
import { Link } from "../../router";
import { SERVICES_NAV_TEXT } from "./navText";

/** Props of {@link ServicesNav}. */
export interface ServicesNavProps {
  /** The screen on show. */
  current: "services" | "groups";
}

/** See the module's description. */
export function ServicesNav({ current }: ServicesNavProps) {
  const t = useText(SERVICES_NAV_TEXT);
  return (
    <nav
      className="services-nav"
      aria-label={t("label")}
    >
      <Link
        to="/services"
        aria-current={current === "services" ? "page" : undefined}
      >
        {t("services")}
      </Link>
      <Link
        to="/groups"
        aria-current={current === "groups" ? "page" : undefined}
      >
        {t("groups")}
      </Link>
    </nav>
  );
}
