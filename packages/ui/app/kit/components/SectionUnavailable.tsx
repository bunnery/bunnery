/**
 * What a section's screens show when the host switched the section off
 * (the `sections` option every UI takes): the section is not in the nav, and
 * a link or bookmark that still reaches it lands here rather than on the
 * not-found screen, which would read as a broken link. Hiding a section is
 * presentation, not access control: the API's permissions still decide.
 */
import type { ComponentType, ReactNode } from "react";
import { defineMessages } from "../i18n/define";
import { useText } from "../i18n/context";
import { EmptyState } from "./EmptyState";
import { PageHeader } from "./PageHeader";

/** The screen's words, which a host may replace per language with `messages`. */
const SECTION_UNAVAILABLE_TEXT = defineMessages("kit.section.unavailable", {
  /** The heading under the section's name. */
  title: "Not available here",
  /** Why, and where the reader can go instead. */
  description:
    "{section} is turned off on this page. The menu lists the sections you can open here.",
  /** The link back to the UI's start page. */
  action: "Go to the start page",
});

/** Props of {@link SectionUnavailable}. */
export interface SectionUnavailableProps {
  /** The section's label, as the nav would show it ("Bans"). */
  section: string;
  /** The UI's own router link, for the way back. */
  Link: ComponentType<{ to: string; children: ReactNode }>;
  /** Where the way back leads: the UI's start page, with the query it keeps. */
  to: string;
}

/** See the module's description. */
export function SectionUnavailable({
  section,
  Link,
  to,
}: SectionUnavailableProps) {
  const t = useText(SECTION_UNAVAILABLE_TEXT);
  return (
    <div
      className="screen"
      data-testid="section-unavailable"
    >
      <PageHeader title={section} />
      <EmptyState
        title={t("title")}
        description={t("description", { section })}
        action={<Link to={to}>{t("action")}</Link>}
      />
    </div>
  );
}
