/**
 * The events filters (ui.md §7): a form whose values go into the URL when
 * applied, back on the first page, so back/forward and a shared link land
 * on the same list. Typing changes nothing until "Apply" (a list read per
 * keystroke would page an operator through half-typed filters). The
 * account-key filters are offered only to an operator who may read
 * accounts (`events:read`): filtering by an account is reading it. The
 * kit's toolbar (layout PR 5b): the address as its search, the time range
 * and the action in the bar, the rest behind "Filters".
 */
import type { EventFilters, FilterField } from "./eventFilters";
import { useState } from "react";
import { Button } from "../../../kit/components/Button";
import { Field } from "../../../kit/components/Field";
import {
  DateTimeInput,
  NumberInput,
  Select,
  TextInput,
} from "../../../kit/components/inputs";
import { Toolbar } from "../../../kit/components/Toolbar";
import { useText } from "../../../kit/i18n";
import { Link } from "../../router";
import { EVENT_ACTIONS } from "./eventFilters";
import { EVENT_FILTERS_TEXT } from "./listText";
import { oneOf } from "../../json";

/** Props of {@link EventFiltersForm}. */
export interface EventFiltersFormProps {
  /** The filters in the URL (the form's starting values). */
  filters: EventFilters;
  /** The fields offered. */
  fields: readonly FilterField[];
  /** Whether the operator may filter by an account (`events:read`); without it those fields are absent. */
  canFilterAccounts: boolean;
  /** Applies the filters (the screen puts them in the URL). */
  onApply: (filters: EventFilters) => void;
  /** Where "Clear" goes (the screen without filters), or `undefined` when nothing is filtered. */
  clearTo: string | undefined;
}

/** The dry-run choice's values. */
type DryRunChoice = "" | "true" | "false";

/** A text field's value, trimmed. */
const trim = (value: string) => value.trim();

/** See the module's description. */
export function EventFiltersForm({
  filters,
  fields,
  canFilterAccounts,
  onApply,
  clearTo,
}: EventFiltersFormProps) {
  const t = useText(EVENT_FILTERS_TEXT);
  const [draft, setDraft] = useState<EventFilters>(filters);
  const [timeProblems, setTimeProblems] = useState<{
    from?: string;
    to?: string;
  }>({});
  const offered = new Set(fields);
  const set = <K extends keyof EventFilters>(name: K, value: EventFilters[K]) =>
    setDraft((current) => ({ ...current, [name]: value }));
  const rangeWrong =
    draft.from !== undefined &&
    draft.to !== undefined &&
    draft.to <= draft.from;
  const blocked =
    timeProblems.from !== undefined ||
    timeProblems.to !== undefined ||
    rangeWrong;
  const submit = () => {
    if (blocked) return;
    onApply({
      ...draft,
      action: trim(draft.action),
      rule: trim(draft.rule),
      route: trim(draft.route),
      ip: trim(draft.ip),
      country: trim(draft.country).toUpperCase(),
      // Without events:read the account filters are not the operator's to set.
      user: canFilterAccounts ? trim(draft.user) : filters.user,
      apiKey: canFilterAccounts ? trim(draft.apiKey) : filters.apiKey,
      username: canFilterAccounts ? trim(draft.username) : filters.username,
    });
  };
  const actionOptions = [
    { value: "", label: t("anyAction") },
    ...EVENT_ACTIONS.map((action) => ({ value: action })),
    // A value the URL holds that this build does not know stays choosable.
    ...(draft.action === "" || oneOf(EVENT_ACTIONS, draft.action) !== undefined
      ? []
      : [{ value: draft.action }]),
  ];
  const timeField = offered.has("time") ? (
    <>
      <Field
        label={t("from")}
        error={timeProblems.from}
      >
        <DateTimeInput
          value={draft.from}
          onChange={(value) => set("from", value)}
          onProblem={(problem) =>
            setTimeProblems((current) => ({ ...current, from: problem }))
          }
          data-testid="filter-from"
        />
      </Field>
      <Field
        label={t("to")}
        error={timeProblems.to ?? (rangeWrong ? t("rangeWrong") : undefined)}
      >
        <DateTimeInput
          value={draft.to}
          onChange={(value) => set("to", value)}
          onProblem={(problem) =>
            setTimeProblems((current) => ({ ...current, to: problem }))
          }
          data-testid="filter-to"
        />
      </Field>
    </>
  ) : null;
  const actionField = offered.has("action") ? (
    <Field label={t("action")}>
      <Select
        placeholder={t("chooseAction")}
        options={actionOptions}
        value={draft.action}
        onChange={(value) => set("action", value)}
        data-testid="filter-action"
      />
    </Field>
  ) : null;
  const ruleField = offered.has("rule") ? (
    <Field label={t("rule")}>
      <TextInput
        placeholder={t("ruleExample")}
        value={draft.rule}
        onChange={(value) => set("rule", value)}
        data-testid="filter-rule"
      />
    </Field>
  ) : null;
  const routeField = offered.has("route") ? (
    <Field label={t("route")}>
      <TextInput
        value={draft.route}
        onChange={(value) => set("route", value)}
        placeholder={t("routeExample")}
        data-testid="filter-route"
      />
    </Field>
  ) : null;
  const ipField = offered.has("ip") ? (
    <Field label={t("address")}>
      <TextInput
        placeholder={t("addressExample")}
        value={draft.ip}
        onChange={(value) => set("ip", value)}
        data-testid="filter-ip"
      />
    </Field>
  ) : null;
  const countryField = offered.has("country") ? (
    <Field label={t("country")}>
      <TextInput
        value={draft.country}
        onChange={(value) => set("country", value)}
        placeholder={t("countryExample")}
        maxLength={2}
        data-testid="filter-country"
      />
    </Field>
  ) : null;
  const asnField = offered.has("asn") ? (
    <Field label={t("asn")}>
      <NumberInput
        placeholder={t("asnExample")}
        value={draft.asn}
        onChange={(value) =>
          set(
            "asn",
            value === undefined || !Number.isInteger(value) || value < 0
              ? undefined
              : value,
          )
        }
        min={0}
        data-testid="filter-asn"
      />
    </Field>
  ) : null;
  const dryRunField = offered.has("dryRun") ? (
    <Field label={t("dryRun")}>
      <Select<DryRunChoice>
        placeholder={t("chooseDryRun")}
        options={[
          { value: "", label: t("both") },
          { value: "true", label: t("dryRunOnly") },
          { value: "false", label: t("enforcedOnly") },
        ]}
        value={
          draft.dryRun === undefined ? "" : draft.dryRun ? "true" : "false"
        }
        onChange={(value) =>
          set("dryRun", value === "" ? undefined : value === "true")
        }
        data-testid="filter-dryRun"
      />
    </Field>
  ) : null;
  const accountsField =
    offered.has("accounts") && canFilterAccounts ? (
      <>
        <Field label={t("userKey")}>
          <TextInput
            placeholder={t("keyExample")}
            value={draft.user}
            onChange={(value) => set("user", value)}
            data-testid="filter-user"
          />
        </Field>
        <Field label={t("apiKeyKey")}>
          <TextInput
            placeholder={t("keyExample")}
            value={draft.apiKey}
            onChange={(value) => set("apiKey", value)}
            data-testid="filter-apiKey"
          />
        </Field>
        <Field label={t("usernameKey")}>
          <TextInput
            placeholder={t("keyExample")}
            value={draft.username}
            onChange={(value) => set("username", value)}
            data-testid="filter-username"
          />
        </Field>
      </>
    ) : null;
  // The address is the search; time and action sit in the bar, the rest
  // behind "Filters" (a form offering one more field keeps it in the bar).
  const moreFields = (
    <>
      {ruleField}
      {routeField}
      {countryField}
      {asnField}
      {dryRunField}
      {accountsField}
    </>
  );
  const offeredMore = [
    ruleField,
    routeField,
    countryField,
    asnField,
    dryRunField,
    accountsField,
  ].filter((field) => field !== null).length;
  const activeCount =
    [
      filters.rule,
      filters.route,
      filters.country,
      filters.user,
      filters.apiKey,
      filters.username,
    ].filter((value) => value !== "").length +
    (filters.asn === undefined ? 0 : 1) +
    (filters.dryRun === undefined ? 0 : 1);
  const inlineMore = offeredMore <= 1;
  return (
    <Toolbar
      label={t("label")}
      testId="events-filters"
      onSubmit={submit}
      {...(ipField === null ? {} : { search: ipField })}
      filters={
        <>
          {timeField}
          {actionField}
          {inlineMore ? moreFields : null}
        </>
      }
      {...(inlineMore ? {} : { more: moreFields, activeCount })}
      actions={
        <>
          <Button
            type="submit"
            variant="primary"
            size="sm"
            disabled={blocked}
            data-testid="filters-apply"
          >
            {t("apply")}
          </Button>
          {clearTo === undefined ? null : (
            <Link
              to={clearTo}
              data-testid="filters-clear"
            >
              {t("clear")}
            </Link>
          )}
        </>
      }
    />
  );
}
