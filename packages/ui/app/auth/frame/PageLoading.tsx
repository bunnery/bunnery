/**
 * A page that is still loading (one loaded on demand): the card in the shape
 * of what comes, a heading, a field and a button, pulsing quietly, then
 * fading out as the page fades in (the kit's loading-to-content transition).
 */
import { revealOnLeave } from "../../kit/components/reveal";
import { useText } from "../../kit/i18n/context";
import { frameText } from "../text/frame";

/** See the module comment. */
export function PageLoading() {
  const t = useText(frameText);
  return (
    <section
      ref={revealOnLeave}
      className="auth-card"
      role="status"
    >
      <span className="visually-hidden">{t("loading")}</span>
      <span
        className="auth-skeleton auth-skeleton-title"
        aria-hidden="true"
      />
      <span
        className="auth-skeleton auth-skeleton-field"
        aria-hidden="true"
      />
      <span
        className="auth-skeleton auth-skeleton-button"
        aria-hidden="true"
      />
    </section>
  );
}
