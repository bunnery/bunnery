import type { RangeModel, TimeRange } from "../range";
import { useState } from "react";
import { useFieldProblems } from "../hooks/useFieldProblems";
import { customRangeIssue, rangeBounds, spanParts } from "../range";
import { Button } from "./Button";
import { Field } from "./Field";
import { DateTimeInput, Select } from "./inputs";
import { useText } from "../i18n/context";
import { defineMessages } from "../i18n/define";

/** The picker's own words; the presets' names come from the UI's range model. */
const RANGE_TEXT = defineMessages("kit.range", {
  /** The preset select's label. */
  range: "Range",
  /** The option that opens the two custom fields. */
  custom: "Custom range…",
  /** The custom range's start field. */
  from: "From",
  /** The custom range's end field. */
  to: "To",
  /** The button that applies the custom range. */
  apply: "Apply",
  /** Said when one of the two custom instants is missing. */
  bothNeeded: "Give both a start and an end.",
  /** Said when the end is not after the start. */
  order: "The end must be after the start.",
  /** Said when the range is shorter than the API reads; `{span}` is the shortest. */
  short: "That range is shorter than {span}.",
  /** `{span}` when the shortest range is one second. */
  aSecond: "a second",
  /** Said when the range is longer than the API keeps; `{span}` is the longest. */
  long: "That range is longer than {span}, which is as far back as this API keeps.",
  /** A number of days, in a span. */
  days: "{count, plural, one {# day} other {# days}}",
  /** A number of hours, in a span. */
  hours: "{count, plural, one {# hour} other {# hours}}",
  /** A number of minutes, in a span. */
  minutes: "{count, plural, one {# minute} other {# minutes}}",
  /** A number of seconds, in a span. */
  seconds: "{count, plural, one {# second} other {# seconds}}",
});

/** The `<select>` value standing for the custom range, which no preset uses. */
const CUSTOM = "custom";

/** Props of {@link RangePicker}. */
export interface RangePickerProps<P extends number = number> {
  /** The UI's range model: its presets, labels and bounds. */
  model: RangeModel<P>;
  /** The range in force. */
  range: TimeRange<P>;
  /** Called with the range the user chose. */
  onChange: (range: TimeRange<P>) => void;
  /** An accessible name, e.g. "Jobs range"; several pickers may share a page. */
  label: string;
  /**
   * The longest span this API can serve (`meta.analytics.maxSpanMs`).
   * Presets beyond it are not offered and a custom range beyond it is
   * refused. Defaults to the model's `maxSpanMs`. `null` sets no longest span:
   * every preset is offered and a custom range may be any length (a job
   * list's `finishedOn` window, which the API does not bound).
   */
  maxSpan?: number | null;
}

/**
 * Picks the range an analytics view is read over (the kit's, moved from the
 * jobs app in PR-U2; each UI passes its range model): a rolling preset, or a
 * custom span between two instants.
 *
 * Choosing a preset applies at once. The custom fields apply on "Apply", so a
 * half-typed start never triggers a read; they open on the instants the
 * current range covers, so switching to custom keeps what is on screen rather
 * than emptying the chart.
 */
export function RangePicker<P extends number>({
  model,
  range,
  onChange,
  label,
  maxSpan = model.maxSpanMs,
}: RangePickerProps<P>) {
  const t = useText(RANGE_TEXT);
  const bounds = rangeBounds(range);
  const [custom, setCustom] = useState<{
    from: number | undefined;
    to: number | undefined;
  }>(() => ({ from: bounds.from, to: bounds.to }));
  const [showCustom, setShowCustom] = useState(range.kind === "custom");
  const problems = useFieldProblems<"from" | "to">();

  const span = (ms: number) => {
    const { unit, count } = spanParts(ms);
    return t(`${unit}s`, { count });
  };
  const issue =
    custom.from === undefined || custom.to === undefined
      ? ({ kind: "missing" } as const)
      : customRangeIssue(custom.from, custom.to, model.minSpanMs, maxSpan);
  const invalid = ((): string | null => {
    if (issue === null) return null;
    switch (issue.kind) {
      case "missing":
        return t("bothNeeded");
      case "order":
        return t("order");
      case "short":
        return t("short", {
          span: issue.span === 1_000 ? t("aSecond") : span(issue.span),
        });
      case "long":
        return t("long", { span: span(issue.span) });
    }
  })();

  return (
    <div
      className="range-picker"
      role="group"
      aria-label={label}
    >
      <Field label={t("range")}>
        <Select
          alwaysSet
          value={
            showCustom
              ? CUSTOM
              : String(range.kind === "preset" ? range.seconds : CUSTOM)
          }
          onChange={(value) => {
            if (value === CUSTOM) {
              // Open on what is on screen now, so the chart does not empty.
              const now = rangeBounds(range);
              setCustom({ from: now.from, to: now.to });
              setShowCustom(true);
              return;
            }
            // The options are the presets', so the value names one.
            const seconds = model.presets.find(
              (preset) => String(preset) === value,
            );
            if (seconds === undefined) return;
            setShowCustom(false);
            onChange({ kind: "preset", seconds });
          }}
          options={[
            // A preset longer than this API keeps is not offered: it would
            // only ever come back clamped.
            ...model.presets
              .filter(
                (seconds) => maxSpan === null || seconds * 1_000 <= maxSpan,
              )
              .map((seconds) => ({
                value: String(seconds),
                label: model.labels[seconds],
              })),
            { value: CUSTOM, label: t("custom") },
          ]}
        />
      </Field>
      {showCustom && (
        <>
          <Field
            label={t("from")}
            error={problems.problems.from}
          >
            <DateTimeInput
              value={custom.from}
              withSeconds
              max={custom.to}
              onChange={(from) =>
                setCustom((current) => ({ ...current, from }))
              }
              onProblem={(problem) => problems.report("from", problem)}
            />
          </Field>
          <Field
            label={t("to")}
            error={problems.problems.to}
            hint={invalid === null || problems.blocked ? undefined : invalid}
          >
            <DateTimeInput
              value={custom.to}
              withSeconds
              min={custom.from}
              max={
                custom.from === undefined || maxSpan === null
                  ? undefined
                  : custom.from + maxSpan
              }
              onChange={(to) => setCustom((current) => ({ ...current, to }))}
              onProblem={(problem) => problems.report("to", problem)}
            />
          </Field>
          <Button
            variant="primary"
            disabled={invalid !== null || problems.blocked}
            onClick={() => {
              if (custom.from !== undefined && custom.to !== undefined) {
                onChange({ kind: "custom", from: custom.from, to: custom.to });
              }
            }}
          >
            {t("apply")}
          </Button>
        </>
      )}
    </div>
  );
}
