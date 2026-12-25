/**
 * The app's brand above the card: its logo, or its name. A dark-scheme logo
 * is drawn beside the light one and the styles show the one the page's
 * scheme needs (the toggle's choice, or the system's).
 */
import { useText } from "../../kit/i18n/context";
import { useAuth } from "../context";
import { frameText } from "../text/frame";

/** The brand, linked to the app's home page when it has one; nothing without a brand. */
export function Brand() {
  const { brand } = useAuth().config;
  const t = useText(frameText);
  if (brand === null) return null;
  const mark =
    brand.logo === null ? (
      <span className="auth-brand-name">{brand.name}</span>
    ) : (
      <>
        <img
          className="auth-brand-logo"
          data-scheme={brand.logoDark === null ? undefined : "light"}
          src={brand.logo}
          alt={brand.name}
        />
        {brand.logoDark !== null && (
          <img
            className="auth-brand-logo"
            data-scheme="dark"
            src={brand.logoDark}
            alt={brand.name}
          />
        )}
      </>
    );
  return (
    <div className="auth-brand">
      {brand.homeUrl === null ? (
        mark
      ) : (
        <a
          className="auth-brand-link"
          href={brand.homeUrl}
          aria-label={
            brand.logo === null ? undefined : t("home", { name: brand.name })
          }
        >
          {mark}
        </a>
      )}
    </div>
  );
}
