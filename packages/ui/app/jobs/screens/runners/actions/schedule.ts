import type { RunnerScheduleDto, ScheduleRunnerBody } from "../../../api/types";
import { isApiError } from "../../../api/errors";
import type { ReactNode } from "react";
import type { DescribeProblem } from "../../../../kit/components/apiProblem";
import type { FieldErrors } from "../../../hooks/useApiMutation";
import { issuesToFieldErrors } from "../../../hooks/useApiMutation";
import { getText } from "../../../../kit/i18n";
import { RUNNER_SCHEDULE_TEXT } from "./text";
import { isOneOf } from "../../../oneOf";

/**
 * The schedule editor's pure half: a form value, its prefill from the stored
 * schedule, its validation, and the `PUT /runners/:runner/schedule` body it
 * becomes. The API stays the authority (a cron expression and a time zone
 * are only fully checked by `Bun.cron` on the server, which answers 400
 * `INVALID_SCHEDULE`); this catches what can be caught before sending.
 */

/** Which kind of schedule the editor edits. */
export type ScheduleMode = "cron" | "every" | "at" | "none";

/** The unit an interval is typed in. */
export type IntervalUnit = "seconds" | "minutes" | "hours";

/** Every {@link ScheduleField}, as an issue path's leaf names it. */
const SCHEDULE_FIELDS = ["cron", "tz", "every", "anchor", "at"] as const;

/** A form field that can carry an error. */
export type ScheduleField = (typeof SCHEDULE_FIELDS)[number];

/** Errors per field. */
export type ScheduleErrors = Partial<Record<ScheduleField, string>>;

/** The API's problems with each field, as {@link scheduleFieldErrors} places them (the API's own words marked). */
export type ScheduleServerErrors = Partial<Record<ScheduleField, ReactNode>>;

/** The editor's state. Every mode's inputs are kept, so switching modes loses nothing. */
export interface ScheduleForm {
  /** The chosen kind. */
  mode: ScheduleMode;
  /** Cron expression (5 fields, 6 with seconds first, or a nickname such as `@daily`). */
  cron: string;
  /** IANA time zone for the cron expression; `""` for the server's zone. */
  tz: string;
  /** Interval amount in {@link everyUnit}; `undefined` when empty. */
  everyAmount: number | undefined;
  /** The interval's unit. */
  everyUnit: IntervalUnit;
  /** Anchor of the interval grid, epoch ms; `undefined` for none (measured from each start). */
  anchor: number | undefined;
  /** The one-off time, epoch ms; `undefined` when empty. */
  at: number | undefined;
}

/** Milliseconds per interval unit. */
export const INTERVAL_UNIT_MS: Readonly<Record<IntervalUnit, number>> = {
  seconds: 1_000,
  minutes: 60_000,
  hours: 3_600_000,
};

/** The longest cron expression the API accepts (`ScheduleBodySchema`). */
export const MAX_CRON_LENGTH = 200;
/** The longest time zone the API accepts (`ScheduleBodySchema`). */
export const MAX_TZ_LENGTH = 100;

/** An empty form in `mode`. */
export function emptyScheduleForm(mode: ScheduleMode = "none"): ScheduleForm {
  return {
    mode,
    cron: "",
    tz: "",
    everyAmount: undefined,
    everyUnit: "minutes",
    anchor: undefined,
    at: undefined,
  };
}

/** Splits ms into the largest unit that holds it exactly (seconds as a fraction when nothing does). */
export function splitInterval(ms: number): {
  amount: number;
  unit: IntervalUnit;
} {
  for (const unit of ["hours", "minutes", "seconds"] as const) {
    if (ms % INTERVAL_UNIT_MS[unit] === 0) {
      return { amount: ms / INTERVAL_UNIT_MS[unit], unit };
    }
  }
  return { amount: ms / INTERVAL_UNIT_MS.seconds, unit: "seconds" };
}

/** The form for a stored schedule (`RunnerInfoDto.schedule`). */
export function formFromSchedule(schedule: RunnerScheduleDto): ScheduleForm {
  const form = emptyScheduleForm();
  if (schedule === null) {
    return form;
  }
  if ("cron" in schedule) {
    return {
      ...form,
      mode: "cron",
      cron: schedule.cron,
      tz: schedule.tz ?? "",
    };
  }
  if ("every" in schedule) {
    const { amount, unit } = splitInterval(schedule.every);
    return {
      ...form,
      mode: "every",
      everyAmount: amount,
      everyUnit: unit,
      anchor: schedule.anchor,
    };
  }
  return { ...form, mode: "at", at: schedule.at };
}

/** An interval in a unit as whole ms, or `undefined` when it is not a positive amount (or rounds to 0 ms). */
export function intervalMs(
  amount: number | undefined,
  unit: IntervalUnit,
): number | undefined {
  if (amount === undefined || !Number.isFinite(amount) || amount <= 0) {
    return undefined;
  }
  const ms = Math.round(amount * INTERVAL_UNIT_MS[unit]);
  return ms >= 1 ? ms : undefined;
}

/** The time zones this browser knows (`Intl.supportedValuesOf`), or `null` when it cannot list them. */
export function supportedTimeZones(): readonly string[] | null {
  // Missing in browsers from before ES2022's Intl additions.
  if (!("supportedValuesOf" in Intl)) {
    return null;
  }
  try {
    return Intl.supportedValuesOf("timeZone");
  } catch {
    return null;
  }
}

/**
 * Whether `tz` names an IANA time zone. It is checked against
 * `Intl.supportedValuesOf("timeZone")` when the browser has it (case
 * insensitively), then against `Intl.DateTimeFormat` — the list holds only
 * canonical names, so an alias such as `US/Eastern`, which the server's
 * `Bun.cron` accepts, would otherwise be refused. A UTC offset (`+01:00`) is
 * not a zone: `Intl` accepts it, `Bun.cron` does not.
 */
export function isValidTimeZone(
  tz: string,
  zones: readonly string[] | null = supportedTimeZones(),
): boolean {
  const name = tz.trim();
  if (name === "" || /^[+-]\d/.test(name)) {
    return false;
  }
  const lower = name.toLowerCase();
  if (zones?.some((zone) => zone.toLowerCase() === lower)) {
    return true;
  }
  try {
    const format = Intl.DateTimeFormat("en", { timeZone: name });
    return format.resolvedOptions().timeZone !== "";
  } catch {
    return false;
  }
}

/**
 * The shape check the server's parser applies before `Bun.cron` sees the
 * expression: 5 fields, 6 with seconds first, or a single `@nickname`.
 * Returns the problem, or `null` when it looks right.
 */
export function cronShapeError(expression: string): string | null {
  const t = getText(RUNNER_SCHEDULE_TEXT);
  const trimmed = expression.trim();
  if (trimmed === "") {
    return t("cronEmpty");
  }
  if (trimmed.length > MAX_CRON_LENGTH) {
    return t("tooLong", { max: String(MAX_CRON_LENGTH) });
  }
  const fields = trimmed.split(/\s+/);
  if (fields.length === 1 && trimmed.startsWith("@")) {
    return null;
  }
  if (fields.length !== 5 && fields.length !== 6) {
    return t("cronFields", { count: fields.length });
  }
  return null;
}

/** Validates the form for its mode. `zones` is what {@link isValidTimeZone} checks against. */
export function validateScheduleForm(
  form: ScheduleForm,
  zones: readonly string[] | null = supportedTimeZones(),
): ScheduleErrors {
  const t = getText(RUNNER_SCHEDULE_TEXT);
  const errors: ScheduleErrors = {};
  switch (form.mode) {
    case "cron": {
      const cron = cronShapeError(form.cron);
      if (cron) {
        errors.cron = cron;
      }
      const tz = form.tz.trim();
      if (tz.length > MAX_TZ_LENGTH) {
        errors.tz = t("tooLong", { max: String(MAX_TZ_LENGTH) });
      } else if (tz !== "" && !isValidTimeZone(tz, zones)) {
        errors.tz = t("tzUnknown", { tz });
      }
      break;
    }
    case "every":
      if (intervalMs(form.everyAmount, form.everyUnit) === undefined) {
        errors.every = t("intervalInvalid");
      }
      break;
    case "at":
      if (form.at === undefined) {
        errors.at = t("atMissing");
      }
      break;
    case "none":
      break;
  }
  return errors;
}

/** The request body's `schedule` for a valid form; `null` unschedules. */
export function scheduleBody(
  form: ScheduleForm,
): ScheduleRunnerBody["schedule"] {
  switch (form.mode) {
    case "cron": {
      const tz = form.tz.trim();
      return { cron: form.cron.trim(), ...(tz ? { tz } : {}) };
    }
    case "every":
      return {
        every: intervalMs(form.everyAmount, form.everyUnit) ?? 0,
        ...(form.anchor === undefined ? {} : { anchor: form.anchor }),
      };
    case "at":
      return { at: form.at ?? 0 };
    case "none":
      return null;
  }
}

/** The field a mode's main value lives in (where a whole-schedule error goes). */
export function mainField(mode: ScheduleMode): ScheduleField | null {
  switch (mode) {
    case "cron":
      return "cron";
    case "every":
      return "every";
    case "at":
      return "at";
    case "none":
      return null;
  }
}

/**
 * A 400 `INVALID_SCHEDULE`'s issues as field errors (path → message, as
 * `useApiMutation` builds them for `VALIDATION`). The API names the part at
 * fault in `issues[].path`: `schedule.cron`, `schedule.tz`, or `schedule`
 * itself for a bare cron string. A bad interval, anchor or time
 * (`schedule.every`, `schedule.anchor`, `schedule.at`) comes as `VALIDATION`
 * instead; {@link scheduleFieldErrors} maps both the same way, and still
 * accepts those paths here, from an API that sent them as `INVALID_SCHEDULE`.
 * `{}` for any other error, and for an `INVALID_SCHEDULE` without issues
 * (an older API), which the editor shows as a banner instead.
 */
export function invalidScheduleErrors(
  error: Error | null,
  describe: DescribeProblem,
): FieldErrors {
  return isApiError(error) && error.code === "INVALID_SCHEDULE"
    ? issuesToFieldErrors(error, describe)
    : {};
}

/**
 * `VALIDATION` field errors (keys are paths within the body, e.g.
 * `schedule.tz`) mapped onto the editor's fields. A path the editor has no
 * input for (`schedule` itself, a union mismatch) goes to the mode's main
 * field; with no field to show it on (mode none), it is returned as `other`.
 */
export function scheduleFieldErrors(
  fieldErrors: FieldErrors,
  mode: ScheduleMode,
): { fields: ScheduleServerErrors; other: ReactNode } {
  const fields: ScheduleServerErrors = {};
  let other: ReactNode;
  for (const [path, message] of Object.entries(fieldErrors)) {
    const leaf = /^schedule\.(cron|tz|every|anchor|at)\b/.exec(path)?.[1];
    const field = isOneOf(SCHEDULE_FIELDS, leaf) ? leaf : mainField(mode);
    if (field) {
      fields[field] ??= message;
    } else {
      other ??= message;
    }
  }
  return { fields, other };
}
