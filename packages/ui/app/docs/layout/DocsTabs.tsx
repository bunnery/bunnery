/**
 * The docs viewer's frame for `shell: "tabs"` (embedding.md §12 item 8):
 * the kit's compact bar holding the one section of `DOCS_SECTIONS` that
 * matches the document, read from the location (the viewer's `/` sends an
 * OpenAPI document to `/http` and an AsyncAPI one to `/ws`). `"full"` and
 * `"none"` draw nothing here: the viewer has no header ({@link DocsBrand}
 * names the app under `"full"`). The bar starts with the app's brand.
 */
import { BrandMark } from "../../kit/components/BrandMark";
import { FrameBar } from "../../kit/components/FrameBar";
import { useDocsUiConfig } from "../context";
import { Link } from "../router";
import { useLocation } from "../routing";
import { useSectionLabel } from "./sectionLabel";
import { docsSectionAt } from "./sections";

/** See the module's description. */
export function DocsTabs() {
  const { brand } = useDocsUiConfig();
  const section = docsSectionAt(useLocation().path);
  const label = useSectionLabel();
  if (section === null) return brand ? <FrameBar brand={brand} /> : null;
  return (
    <FrameBar
      brand={brand}
      tabs={
        <li>
          <Link
            to={section.path}
            activeMatch="prefix"
            className="app-tab"
          >
            {label(section.id)}
          </Link>
        </li>
      }
    />
  );
}

/**
 * The docs viewer's one header row under `shell: "full"` when the app has a
 * brand: the brand, then the viewer's title. Without a brand the viewer
 * draws no header, as before.
 */
export function DocsBrand() {
  const { brand, title } = useDocsUiConfig();
  if (!brand) return null;
  return (
    <header
      className="docs-brand"
      data-testid="docs-brand"
    >
      <BrandMark brand={brand} />
      <span className="docs-brand-title">{title}</span>
    </header>
  );
}
