/**
 * What a mounted or embedded UI tells its host about its language, for a
 * host's own side menu: the locale shown (`onLocaleChange`) and its
 * sections' names in it (`onSectionLabels`, a mount's `sectionLabels()`).
 * Rendered inside the kit's `I18nProvider`, so it reads the text the UI
 * shows: the host's messages, a built-in translation, what a source loaded
 * and what a machine translator answered. Loaded on demand by
 * `./hostReportSlot`. Nothing runs at load.
 */
import type { HostReportProps, SectionLabels } from "./hostReportStore";
import { useEffect, useRef } from "react";
import { useI18n } from "./i18n/context";

/** A UI without sections has no names. */
const NO_LABELS: SectionLabels = Object.freeze({});

/** The names of a UI without sections. */
function useNoLabels(): SectionLabels {
  return NO_LABELS;
}

/** Whether two sets of names are the same. */
function sameLabels(a: SectionLabels | undefined, b: SectionLabels): boolean {
  if (a === b) return true;
  if (a === undefined) return false;
  const keys = Object.keys(b);
  if (Object.keys(a).length !== keys.length) return false;
  return keys.every((key) => a[key] === b[key]);
}

/**
 * Tells the host the locale shown and its sections' names after the first
 * render, and again after each change, once each: a name changes when the
 * locale does, and when a message for it arrives later (a source's, a
 * machine translator's). Renders nothing.
 */
export function HostReport({ source, callbacks, store }: HostReportProps) {
  const labels = (source?.use ?? useNoLabels)();
  const locale = useI18n()?.locale ?? "en";
  // What the host was last told; kept across StrictMode's second effect run.
  const told = useRef<{ labels?: SectionLabels; locale?: string }>({});
  useEffect(() => {
    store.current = labels;
    if (source === undefined || sameLabels(told.current.labels, labels)) {
      return;
    }
    told.current.labels = labels;
    callbacks().onSectionLabels?.(labels);
  }, [labels, source, store, callbacks]);
  useEffect(() => {
    if (told.current.locale === locale) return;
    told.current.locale = locale;
    callbacks().onLocaleChange?.(locale);
  }, [locale, callbacks]);
  return null;
}
