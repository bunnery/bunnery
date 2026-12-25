/**
 * What a mounted or embedded UI tells its host about its language, for a
 * host's own side menu (`onLocaleChange`, `onSectionLabels`, a mount's
 * `sectionLabels()`): the types the mount, the embed and the report share,
 * and the store a mount's `sectionLabels()` reads. Nothing runs at load.
 */
import type { MountOptions } from "../../lib/kit/browser/mount.ts";

/** A UI's section names, by section id. */
export type SectionLabels = Readonly<Record<string, string>>;

/** Where a UI's section names come from, as its mount and embed give them to the kit. */
export interface SectionLabelsSource {
  /** Every section's English: what `sectionLabels()` answers before the first report. */
  english: SectionLabels;
  /** A hook giving every section's name in the locale shown, the same object while the text is. */
  use: () => SectionLabels;
}

/** The host's callbacks, as the latest options give them. */
export interface HostReportCallbacks {
  /** See `MountOptions.onLocaleChange`. */
  onLocaleChange?: MountOptions["onLocaleChange"];
  /** Called with every section's name after the first render and whenever one changes. */
  onSectionLabels?: (labels: SectionLabels) => void;
}

/** What a mount's `sectionLabels()` reads: the names last reported. */
export interface SectionLabelsStore {
  /** The names last reported, or the English before the first report. */
  current: SectionLabels;
}

/** A UI without sections has no names. */
const NO_LABELS: SectionLabels = Object.freeze({});

/** A store starting with `source`'s English, or none for a UI without sections. */
export function createSectionLabelsStore(
  source: SectionLabelsSource | undefined,
): SectionLabelsStore {
  return { current: source?.english ?? NO_LABELS };
}

/** Props of {@link HostReportSlot}, and of the report it loads. */
export interface HostReportProps {
  /** The UI's section names, if it has sections. */
  source: SectionLabelsSource | undefined;
  /** The host's callbacks, read when each is due. */
  callbacks: () => HostReportCallbacks;
  /** Where a mount's `sectionLabels()` reads from. */
  store: SectionLabelsStore;
}
