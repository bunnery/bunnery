/**
 * The Events console: a live tail of the API's socket. Routed from
 * `routes.tsx` at `/events` (lazily, see `../lazy.tsx`).
 */
import type { FormEvent, ReactNode } from "react";
import type {
  EventName,
  EventWire,
  JobsApiAckRejection,
  JobsApiGapMessage,
} from "../../api/types";
import type { BadgeTone } from "../../../kit/components/Badge";
import type { LiveStatus } from "../../live";
import type {
  ChannelChoice,
  ChannelScope,
  IgnoredType,
  LogRow,
} from "./eventLog";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { queryKeys } from "../../api/queryKeys";
import { jobPath, queuePath } from "../../api/queues";
import { listRunners, runnerKeys, runnerPath } from "../../api/runners";
import { Badge } from "../../../kit/components/Badge";
import { Button } from "../../../kit/components/Button";
import { Card } from "../../../kit/components/Card";
import { EmptyState } from "../../../kit/components/EmptyState";
import { PageHeader } from "../../../kit/components/PageHeader";
import { Field } from "../../../kit/components/Field";
import { Checkbox, Select, TextInput } from "../../../kit/components/inputs";
import { JsonView } from "../../../kit/components/JsonView";
import { Table } from "../../../kit/components/Table";
import { useApiClient } from "../../context";
import { useFormat, useText } from "../../../kit/i18n";
import { useLiveStatus, useLiveSubscription } from "../../live";
import { useCan, useMeta } from "../../meta/hooks";
import { Link } from "../../router";
import { isSummonEvent, summonEventSummary } from "../queues/panels/summonText";
import { useUrlParams } from "../queues/urlState";
import {
  channelName,
  dedupeSummon,
  defaultChoice,
  matchesTypes,
  MAX_PAUSED,
  MAX_ROWS,
  parseChannel,
  prependRows,
  readTypes,
  scopesFor,
  typesFor,
} from "./eventLog";
import { EVENTS_TEXT } from "./text";

/** The message naming each scope in the scope select. */
const SCOPE_KEYS = {
  all: "scopeAll",
  queues: "scopeQueues",
  queue: "scopeQueue",
  job: "scopeJob",
  runners: "scopeRunners",
  runner: "scopeRunner",
  workers: "scopeWorkers",
  queueWorkers: "scopeQueueWorkers",
} as const satisfies Readonly<Record<ChannelScope, string>>;

/** Scopes that name no target, applied as soon as they are picked. */
const BROAD_SCOPES: ReadonlySet<ChannelScope> = new Set<ChannelScope>([
  "all",
  "queues",
  "runners",
  "workers",
]);

/** What the picker is editing before it is applied. */
interface Draft {
  /** The scope. */
  scope: ChannelScope;
  /** The queue, for `queue` and `job`. */
  queue: string;
  /** The runner, for `runner`. */
  runner: string;
  /** The job id, for `job`. */
  id: string;
}

/** A draft from an applied choice. */
function draftOf(choice: ChannelChoice): Draft {
  return {
    scope: choice.scope,
    queue:
      choice.scope === "queue" ||
      choice.scope === "job" ||
      choice.scope === "queueWorkers"
        ? choice.queue
        : "",
    runner: choice.scope === "runner" ? choice.runner : "",
    id: choice.scope === "job" ? choice.id : "",
  };
}

/** The choice a draft names, or `null` while a target is missing. */
function choiceOf(draft: Draft): ChannelChoice | null {
  switch (draft.scope) {
    case "all":
    case "queues":
    case "runners":
    case "workers":
      return { scope: draft.scope };
    case "queueWorkers":
      return draft.queue ? { scope: "queueWorkers", queue: draft.queue } : null;
    case "queue":
      return draft.queue ? { scope: "queue", queue: draft.queue } : null;
    case "runner":
      return draft.runner ? { scope: "runner", runner: draft.runner } : null;
    case "job":
      return draft.queue && draft.id
        ? { scope: "job", queue: draft.queue, id: draft.id }
        : null;
  }
}

/** Props of {@link TargetInput}. */
interface TargetInputProps {
  /** The field's label. */
  label: string;
  /** The chosen name. */
  value: string;
  /** Names to choose from; `undefined` (not listable) or empty gives a text box. */
  names: readonly string[] | undefined;
  /** Sets the name. */
  onChange: (value: string) => void;
}

/** A target picker: a select over the listed names when there are some, else a text box. */
function TargetInput({ label, value, names, onChange }: TargetInputProps) {
  const t = useText(EVENTS_TEXT);
  return (
    <Field label={label}>
      {names && names.length > 0 ? (
        <Select
          placeholder={t("chooseName")}
          options={[
            { value: "", label: t("choose") },
            ...names.map((name) => ({ value: name })),
          ]}
          value={names.includes(value) ? value : ""}
          onChange={onChange}
        />
      ) : (
        <TextInput
          placeholder={t("targetExample")}
          value={value}
          onChange={onChange}
          maxLength={200}
          autoComplete="off"
          spellCheck={false}
        />
      )}
    </Field>
  );
}

/** Props of {@link ChannelPicker}. */
interface ChannelPickerProps {
  /** The applied choice. */
  choice: ChannelChoice;
  /** Applies a new choice. */
  onApply: (choice: ChannelChoice) => void;
}

/**
 * Picks the channel: a scope, then its queue (from the queue list), runner
 * (from the runner list) or job (a queue and an id). A broad scope applies
 * at once; a targeted one on "Watch".
 */
function ChannelPicker({ choice, onApply }: ChannelPickerProps) {
  const t = useText(EVENTS_TEXT);
  const api = useApiClient();
  const meta = useMeta();
  const canQueues = useCan("queues.list");
  const canRunners = useCan("runners.list");
  const [draft, setDraft] = useState<Draft>(() => draftOf(choice));
  const needsQueue =
    draft.scope === "queue" ||
    draft.scope === "job" ||
    draft.scope === "queueWorkers";
  const queues = useQuery({
    queryKey: queryKeys.queues(""),
    queryFn: ({ signal }) => api.listQueues("", signal),
    enabled: needsQueue && canQueues,
  });
  const runners = useQuery({
    queryKey: runnerKeys.list(),
    queryFn: ({ signal }) => listRunners(api, signal),
    enabled: draft.scope === "runner" && canRunners,
  });
  const next = choiceOf(draft);

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (next) {
      onApply(next);
    }
  };

  return (
    <form
      className="events-picker"
      onSubmit={onSubmit}
      aria-label={t("channel")}
    >
      <Field label={t("channel")}>
        <Select
          alwaysSet
          options={scopesFor(meta.mode).map((scope) => ({
            value: scope,
            label: t(SCOPE_KEYS[scope]),
          }))}
          value={draft.scope}
          onChange={(scope) => {
            const updated = { ...draft, scope };
            setDraft(updated);
            const applied = BROAD_SCOPES.has(scope) ? choiceOf(updated) : null;
            if (applied) {
              onApply(applied);
            }
          }}
        />
      </Field>
      {needsQueue && (
        <TargetInput
          label={t("queue")}
          value={draft.queue}
          names={queues.data?.items.map((queue) => queue.name)}
          onChange={(queue) => setDraft({ ...draft, queue })}
        />
      )}
      {draft.scope === "job" && (
        <Field label={t("jobId")}>
          <TextInput
            placeholder={t("jobIdExample")}
            value={draft.id}
            onChange={(id) => setDraft({ ...draft, id })}
            autoComplete="off"
            spellCheck={false}
          />
        </Field>
      )}
      {draft.scope === "runner" && (
        <TargetInput
          label={t("runner")}
          value={draft.runner}
          names={runners.data?.items.map((runner) => runner.id)}
          onChange={(runner) => setDraft({ ...draft, runner })}
        />
      )}
      {!BROAD_SCOPES.has(draft.scope) && (
        <Button
          type="submit"
          variant="primary"
          disabled={next === null}
        >
          {t("watch")}
        </Button>
      )}
    </form>
  );
}

/** Props of {@link TypeFilter}. */
interface TypeFilterProps {
  /** The types the channel can carry. */
  allowed: readonly EventName[];
  /** The chosen ones; empty means every type. */
  selected: readonly EventName[];
  /** Sets the filter. */
  onChange: (types: EventName[]) => void;
}

/** The event-type filter: a checkbox per type, under a summary of the choice. */
function TypeFilter({ allowed, selected, onChange }: TypeFilterProps) {
  const t = useText(EVENTS_TEXT);
  const toggle = (type: EventName, on: boolean) =>
    onChange(
      allowed.filter((candidate) =>
        candidate === type ? on : selected.includes(candidate),
      ),
    );
  return (
    <details className="events-types">
      <summary data-testid="events-types-summary">
        {selected.length === 0
          ? t("typesAll")
          : t("types", { types: selected.join(", ") })}
      </summary>
      <fieldset>
        <legend className="visually-hidden">{t("eventTypes")}</legend>
        <div className="events-type-grid">
          {allowed.map((type) => (
            <Checkbox
              key={type}
              label={type}
              checked={selected.includes(type)}
              onChange={(on) => toggle(type, on)}
            />
          ))}
        </div>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => onChange([])}
          disabled={selected.length === 0}
        >
          {t("allTypes")}
        </Button>
      </fieldset>
    </details>
  );
}

/** A message's `<code>` tag. */
function codeTag(children: ReactNode): ReactNode {
  return <code>{children}</code>;
}

/** A message's `<strong>` tag. */
function strongTag(children: ReactNode): ReactNode {
  return <strong>{children}</strong>;
}

/** The tags of a refused channel's message. */
const REFUSED_TAGS = { code: codeTag, strong: strongTag } as const;

/** The watched channel's `<code>`, which the tests find by its id. */
function watchedCodeTag(children: ReactNode): ReactNode {
  return <code data-testid="events-channel">{children}</code>;
}

/** Props of {@link IgnoredTypesNote}. */
interface IgnoredTypesNoteProps {
  /** The names the filter left out. */
  ignored: readonly IgnoredType[];
  /** The channel, for the reason. */
  channel: string;
  /** Whether nothing was left to filter on, so every type shows. */
  showingAll: boolean;
}

/** Says which names in the URL's `types` the filter ignores, so none is dropped silently. */
function IgnoredTypesNote({
  ignored,
  channel,
  showingAll,
}: IgnoredTypesNoteProps) {
  const t = useText(EVENTS_TEXT);
  if (ignored.length === 0) {
    return null;
  }
  return (
    <p
      className="events-types-ignored"
      role="note"
      data-testid="events-types-ignored"
    >
      {t("ignored")}{" "}
      {ignored.map((entry, index) => (
        <span key={entry.name}>
          {index > 0 ? "; " : ""}
          {entry.reason === "unknown"
            ? t.rich("ignoredUnknown", { name: entry.name, code: codeTag })
            : t.rich("ignoredChannel", {
                name: entry.name,
                channel,
                code: codeTag,
              })}
        </span>
      ))}
      {showingAll ? <>. {t("showingAll")}</> : "."}
    </p>
  );
}

/** `hh:mm:ss.mmm`, local time. */
function clock(ms: number): string {
  const date = new Date(ms);
  const pad = (value: number, width = 2) => String(value).padStart(width, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`;
}

/** A colour per outcome: failures red, trouble amber, successes green. */
function toneOf(event: EventWire): BadgeTone {
  switch (event.type) {
    case "failed":
    case "dead":
    case "timeout":
    case "killed":
      return "danger";
    case "retrying":
    case "stalled":
    case "skipped":
      return "warning";
    case "completed":
    case "succeeded":
      return "success";
    default:
      return "neutral";
  }
}

/** An event's id: a queue event's job, linked to its screen; a runner event's run or a worker event's worker incarnation, as text. */
function EventId({ event }: { event: EventWire }) {
  if (event.id === undefined) {
    return <span className="muted">—</span>;
  }
  if (event.kind === "queue") {
    return <Link to={jobPath(event.target, event.id)}>{event.id}</Link>;
  }
  return <code>{event.id}</code>;
}

/**
 * The kind badge's tone: one per kind, so a worker event does not pass for a
 * runner's. `neutral` for workers, because the type badge beside it gives
 * success, warning and danger their meaning.
 */
const KIND_TONE: Readonly<Record<EventWire["kind"], BadgeTone>> = {
  queue: "info",
  runner: "accent",
  worker: "neutral",
};

/** One event row. */
function EventRow({ row, event }: { row: LogRow; event: EventWire }) {
  const t = useText(EVENTS_TEXT);
  const at = new Date(event.at).toISOString();
  return (
    <tr
      data-testid="event-row"
      data-type={event.type}
    >
      <td className="events-time">
        <time
          dateTime={at}
          title={at}
        >
          {clock(event.at)}
        </time>
      </td>
      <td className="events-kind">
        <Badge tone={KIND_TONE[event.kind]}>{event.kind}</Badge>{" "}
        <Badge tone={toneOf(event)}>{event.type}</Badge>
      </td>
      <td className="events-target">
        <Link
          to={
            // A worker event's target is the QUEUE the worker consumes.
            event.kind === "runner"
              ? runnerPath(event.target)
              : queuePath(event.target)
          }
        >
          {event.target}
        </Link>
      </td>
      <td className="events-id">
        <EventId event={event} />
      </td>
      <td className="events-payload">
        {event.kind === "queue" &&
          event.type === "summon" &&
          isSummonEvent(event.payload) && (
            // A summon attempt in words above its payload: the outcome, how
            // many workers, the summoner and why the check ran.
            <p
              className="events-summary"
              data-testid="event-summon-summary"
            >
              {summonEventSummary(event.payload)}
            </p>
          )}
        <JsonView
          value={event.payload}
          label={t("payload", { type: event.type, key: row.key })}
          expandDepth={0}
          copyable={false}
        />
      </td>
    </tr>
  );
}

/** A gap row: events in a range may have been lost. */
function GapRow({ row, gap }: { row: LogRow; gap: JobsApiGapMessage }) {
  const t = useText(EVENTS_TEXT);
  const channels = gap.channels ? gap.channels.join(", ") : undefined;
  return (
    <tr
      data-testid="event-row"
      data-type="gap"
      className="events-gap"
    >
      <td className="events-time">{clock(row.receivedAt)}</td>
      <td colSpan={4}>
        <strong>{t("gap", { reason: gap.reason })}</strong>{" "}
        <span className="muted">
          {/*
            A gap on a connection that has carried no sequenced event yet
            (`queue-discovered` right after subscribing) is 0–0, which reads
            as a range of nothing; there the range is left out.
          */}
          {gap.toSeq > 0
            ? channels === undefined
              ? t("missingRange", { from: gap.fromSeq, to: gap.toSeq })
              : t("missingRangeOn", {
                  from: gap.fromSeq,
                  to: gap.toSeq,
                  channels,
                })
            : channels === undefined
              ? t("missing")
              : t("missingOn", { channels })}
        </span>
      </td>
    </tr>
  );
}

/** Why the log may stay empty, from the live status. */
function EmptyLog({
  status,
  channel,
}: {
  status: LiveStatus;
  channel: string;
}) {
  const t = useText(EVENTS_TEXT);
  if (status.publishing === false) {
    return (
      <EmptyState
        title={t("notPublishingTitle")}
        description={t("notPublishingDescription")}
      />
    );
  }
  if (status.events === "local") {
    return (
      <EmptyState
        title={t("localTitle")}
        description={t("localDescription")}
      />
    );
  }
  if (status.state === "off" || status.state === "refused") {
    return (
      <EmptyState
        title={t("offTitle")}
        description={status.detail ?? t("noSocket")}
      />
    );
  }
  return (
    <EmptyState
      title={t("waitingTitle")}
      description={t.rich("waitingDescription", { channel, code: codeTag })}
    />
  );
}

/** The channels the server refused, each with why. */
function Rejections({
  rejected,
}: {
  rejected: readonly JobsApiAckRejection[];
}) {
  const t = useText(EVENTS_TEXT);
  if (rejected.length === 0) {
    return null;
  }
  return (
    <div
      className="events-rejected"
      role="alert"
      data-testid="events-rejected"
    >
      {rejected.map((rejection) => (
        <p key={`${rejection.channel}:${rejection.code}`}>
          {rejection.detail
            ? t.rich("refusedDetail", {
                channel: rejection.channel,
                reason: rejection.code,
                detail: rejection.detail,
                ...REFUSED_TAGS,
              })
            : t.rich("refused", {
                channel: rejection.channel,
                reason: rejection.code,
                ...REFUSED_TAGS,
              })}
        </p>
      ))}
    </div>
  );
}

/** What the paused display holds back. */
interface Held {
  /** Rows waiting, oldest first (at most {@link MAX_PAUSED}). */
  rows: LogRow[];
  /** Rows that arrived after the cap, dropped. */
  dropped: number;
}

/**
 * `/events`: the live event tail. The channel and type filter live in the
 * URL (`channel`, `types`); the log keeps the latest {@link MAX_ROWS} rows,
 * newest first, and pausing holds up to {@link MAX_PAUSED} more.
 */
export function EventsScreen() {
  const t = useText(EVENTS_TEXT);
  const f = useFormat();
  const meta = useMeta();
  const status = useLiveStatus();
  const [params, update] = useUrlParams();
  const choice =
    parseChannel(params.get("channel"), meta.mode) ?? defaultChoice(meta.mode);
  const channel = channelName(choice);
  const allowed = typesFor(choice);
  const rawTypes = params.get("types");
  const typesParam = readTypes(rawTypes, allowed);
  const { types } = typesParam;

  // Prefixed names (`queue.completed`) are written back bare.
  useEffect(() => {
    if (rawTypes !== null && typesParam.normalized !== rawTypes) {
      update({ types: typesParam.normalized });
    }
  }, [rawTypes, typesParam.normalized, update]);

  const [rows, setRows] = useState<LogRow[]>([]);
  const [paused, setPaused] = useState(false);
  const [held, setHeld] = useState<Held>({ rows: [], dropped: 0 });
  const nextKeyRef = useRef(0);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const typesRef = useRef(types);
  typesRef.current = types;
  // The summon event ids heard, for `dedupeSummon`: kept across Clear and a
  // channel change, since a shared unit's copies may still be arriving.
  const seenRef = useRef<readonly string[]>([]);

  const add = useCallback((row: LogRow) => {
    if (pausedRef.current) {
      setHeld((current) =>
        current.rows.length >= MAX_PAUSED
          ? { rows: current.rows, dropped: current.dropped + 1 }
          : { rows: [...current.rows, row], dropped: current.dropped },
      );
    } else {
      setRows((current) => prependRows(current, [row]));
    }
  }, []);

  const onEvent = useCallback(
    (event: EventWire) => {
      // Another screen may hold this channel with a wider filter, and the
      // client merges filters per channel, so filter here too.
      if (!matchesTypes(event, typesRef.current)) {
        return;
      }
      // A shared summon unit's event arrives once per queue it serves: one
      // row. Checked after the filter, so only an id that was shown counts.
      const dedupe = dedupeSummon(seenRef.current, event);
      seenRef.current = dedupe.seen;
      if (dedupe.duplicate) {
        return;
      }
      add({
        key: nextKeyRef.current++,
        kind: "event",
        receivedAt: Date.now(),
        event,
      });
    },
    [add],
  );
  const onGap = useCallback(
    (gap: JobsApiGapMessage) =>
      add({
        key: nextKeyRef.current++,
        kind: "gap",
        receivedAt: Date.now(),
        gap,
      }),
    [add],
  );

  const { rejected } = useLiveSubscription({
    channels: [channel],
    events: types.length === 0 ? undefined : types,
    onEvent,
    onGap,
  });

  const pause = () => {
    pausedRef.current = true;
    setPaused(true);
  };
  const resume = () => {
    pausedRef.current = false;
    setRows((current) => prependRows(current, held.rows));
    setHeld({ rows: [], dropped: 0 });
    setPaused(false);
  };
  const clear = () => {
    setRows([]);
    setHeld({ rows: [], dropped: 0 });
  };

  const apply = (next: ChannelChoice) => {
    const nextAllowed = typesFor(next);
    update({
      channel: channelName(next),
      types:
        types.filter((type) => nextAllowed.includes(type)).join(",") || null,
    });
  };

  return (
    <div
      className="screen events-screen"
      data-testid="events-screen"
    >
      <PageHeader title={t("title")} />
      <Card
        title={t("subscription")}
        className="events-controls"
      >
        <ChannelPicker
          key={channel}
          choice={choice}
          onApply={apply}
        />
        <TypeFilter
          allowed={allowed}
          selected={types}
          onChange={(next) => update({ types: next.join(",") || null })}
        />
        <IgnoredTypesNote
          ignored={typesParam.ignored}
          channel={channel}
          showingAll={types.length === 0}
        />
        <p className="muted events-channel">
          {t.rich("watching", { channel, code: watchedCodeTag })}
        </p>
        <Rejections rejected={rejected} />
      </Card>
      <Card
        title={t("log")}
        actions={
          <div className="events-actions">
            <span
              className="muted"
              data-testid="events-count"
            >
              {t("rows", { count: rows.length, max: f.number(MAX_ROWS) })}
            </span>
            {paused && (
              <span
                className="events-held"
                data-testid="events-held"
              >
                {held.dropped > 0
                  ? t("heldDropped", {
                      held: f.number(held.rows.length),
                      dropped: f.number(held.dropped),
                    })
                  : t("held", { held: f.number(held.rows.length) })}
              </span>
            )}
            {/* The label says what a press does; an aria-pressed on top would
                contradict it ("Resume, pressed"). */}
            <Button
              size="sm"
              onClick={paused ? resume : pause}
            >
              {paused ? t("resume") : t("pause")}
            </Button>
            <Button
              size="sm"
              onClick={clear}
              disabled={rows.length === 0 && held.rows.length === 0}
            >
              {t("clear")}
            </Button>
          </div>
        }
      >
        {rows.length === 0 ? (
          <EmptyLog
            status={status}
            channel={channel}
          />
        ) : (
          <Table
            label={t("table")}
            className="events-table"
          >
            <thead>
              <tr>
                <th scope="col">{t("columnTime")}</th>
                <th scope="col">{t("columnEvent")}</th>
                <th scope="col">{t("columnTarget")}</th>
                <th scope="col">{t("columnId")}</th>
                <th scope="col">{t("columnPayload")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) =>
                row.kind === "event" ? (
                  <EventRow
                    key={row.key}
                    row={row}
                    event={row.event}
                  />
                ) : (
                  <GapRow
                    key={row.key}
                    row={row}
                    gap={row.gap}
                  />
                ),
              )}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}
