/**
 * The idle timeout's durations in the locale shown: `useIdleWords()` gives
 * the timeout in words ("15 minutes") and the countdown as a screen reader
 * hears it ("47 seconds left."), from the `kit.idle` messages and the
 * locale's list format.
 */
import type { DurationUnits } from "./format";
import { useMemo } from "react";
import { useFormat, useText } from "../i18n/context";
import { durationWords, spokenTimeLeft } from "./format";
import { IDLE_TEXT } from "./text";

/** What {@link useIdleWords} gives. */
export interface IdleWords {
  /** A length of time in words, to the second. */
  duration: (ms: number) => string;
  /** The time left, as a sentence for screen readers. */
  timeLeft: (seconds: number) => string;
}

/** See the module's description. */
export function useIdleWords(): IdleWords {
  const t = useText(IDLE_TEXT);
  const { locale } = useFormat();
  return useMemo(() => {
    const list = new Intl.ListFormat(locale, { type: "unit", style: "narrow" });
    const units: DurationUnits = {
      hours: (count) => t("hours", { count }),
      minutes: (count) => t("minutes", { count }),
      seconds: (count) => t("seconds", { count }),
      join: (parts) => list.format(parts),
    };
    return {
      duration: (ms) => durationWords(ms, units),
      timeLeft: (seconds) =>
        spokenTimeLeft(seconds, units, (time) => t("timeLeft", { time })),
    };
  }, [t, locale]);
}
