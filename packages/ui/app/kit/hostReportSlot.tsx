/**
 * The slot a mounted or embedded UI renders for its host's report
 * (`./hostReport`): a chunk of its own, loaded only for a UI with sections
 * or a host listening, so a mount without either carries none of it.
 * Nothing runs at load.
 */
import type { HostReportProps } from "./hostReportStore";
import { lazy, Suspense } from "react";

/** The report, loaded on first use. */
const HostReport = /* @__PURE__ */ lazy(async () => ({
  default: (await import("./hostReport")).HostReport,
}));

/**
 * The report, for a UI with sections or a host with a callback, else
 * nothing; it renders nothing itself, and its boundary keeps its load from
 * holding up the UI.
 */
export function HostReportSlot(props: HostReportProps) {
  const { onLocaleChange, onSectionLabels } = props.callbacks();
  const needed =
    props.source !== undefined ||
    onLocaleChange !== undefined ||
    onSectionLabels !== undefined;
  if (!needed) return null;
  return (
    <Suspense fallback={null}>
      <HostReport {...props} />
    </Suspense>
  );
}
