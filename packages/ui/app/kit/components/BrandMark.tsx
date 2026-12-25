/**
 * The app's brand (the `brand` option every UI takes) as the shell's header
 * and the `"tabs"` bar draw it: the logo (its dark version under a dark
 * scheme) and the name, linking to `homeUrl` when there is one. The logo is
 * decorative, the name beside it being its text. Draws nothing without a
 * brand, so a UI without the option looks as it did.
 */
import type { ResolvedUiBrand } from "../../../lib/kit/browser/brand.ts";

/** Props of {@link BrandMark}. */
export interface BrandMarkProps {
  /** The UI config's `brand`; `null` or unset draws nothing. */
  brand: ResolvedUiBrand | null | undefined;
}

/** See the module's description. */
export function BrandMark({ brand }: BrandMarkProps) {
  if (!brand) return null;
  const content = (
    <>
      {brand.logo !== null && (
        <img
          className="app-brand-logo"
          src={brand.logo}
          alt=""
          data-scheme={brand.logoDark === null ? undefined : "light"}
        />
      )}
      {brand.logoDark !== null && (
        <img
          className="app-brand-logo"
          src={brand.logoDark}
          alt=""
          data-scheme="dark"
        />
      )}
      <span className="app-brand-name">{brand.name}</span>
    </>
  );
  return brand.homeUrl === null ? (
    <span
      className="app-brand-mark"
      data-testid="brand"
    >
      {content}
    </span>
  ) : (
    <a
      className="app-brand-mark"
      href={brand.homeUrl}
      data-testid="brand"
    >
      {content}
    </a>
  );
}

/**
 * The brand's logo alone (and its dark version), decorative: what the idle
 * timeout's lock screen shows above its heading, which names the app.
 * Draws nothing without a logo.
 */
export function BrandLogo({ brand }: BrandMarkProps) {
  if (!brand || (brand.logo === null && brand.logoDark === null)) return null;
  return (
    <span
      className="app-brand-mark idle-brand"
      data-testid="brand-logo"
    >
      {brand.logo !== null && (
        <img
          className="app-brand-logo"
          src={brand.logo}
          alt=""
          data-scheme={brand.logoDark === null ? undefined : "light"}
        />
      )}
      {brand.logoDark !== null && (
        <img
          className="app-brand-logo"
          src={brand.logoDark}
          alt=""
          data-scheme="dark"
        />
      )}
    </span>
  );
}
