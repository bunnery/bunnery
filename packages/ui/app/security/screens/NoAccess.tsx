/**
 * What a deep link to a section shows when the operator may not read it on
 * the scope (the user's decision): which section, which scope, and the
 * permission it needs, with the scope picker still in the header.
 */
import { scopeLabel } from "../scope/scope";
import { PageHeader } from "../../kit/components/PageHeader";
import { useText } from "../../kit/i18n";
import { NO_ACCESS_TEXT } from "./text";

/** Props of {@link NoAccess}. */
export interface NoAccessProps {
  /** The section's label. */
  section: string;
  /** The scope on screen, or `null` when the operator can read none. */
  scope: string | null;
  /** The permission the section needs. */
  needs: string;
}

/** See the module's description. */
export function NoAccess({ section, scope, needs }: NoAccessProps) {
  const t = useText(NO_ACCESS_TEXT);
  return (
    <div
      className="screen"
      data-testid="no-access"
    >
      <PageHeader title={t("title")} />
      <p>
        {scope === null
          ? t("noScope", { section })
          : t("notHere", { section, scope: scopeLabel(scope), needs })}
      </p>
    </div>
  );
}
