/**
 * The event detail drawer (`/events/:id`, ui.md §7's "Events list"): one
 * event, whole, with its redacted request — the headers, the query, the
 * JSON body's fields and the answer sent — over the list, in a dialog
 * (Escape, the close button and "Back to the events" return to the list
 * with its query). It reads `GET /analytics/events/:id`, which needs
 * `events:read` on the event's own service: a 403 says "No access" here, a
 * 404 "Not found". From it, the subject goes to the ban form or the
 * list-entry form, pre-filled (the URL contract in `prefill.ts`), each link
 * present only when the operator may use that form on the scope.
 */
import type { ReactNode } from "react";
import type { EventDetailDto } from "./eventFilters";
import { useQuery } from "@tanstack/react-query";
import { Dialog } from "../../../kit/components/Dialog";
import { JsonView } from "../../../kit/components/JsonView";
import { KeyValue } from "../../../kit/components/KeyValue";
import { Spinner } from "../../../kit/components/Spinner";
import { useText } from "../../../kit/i18n";
import { dataOf } from "../../api/client";
import { isApiError } from "../../api/errors";
import { ErrorView } from "../../components/ErrorView";
import { useSecurityClient } from "../../context";
import { useCan } from "../../meta/hooks";
import { Link } from "../../router";
import { useNavigate } from "../../routing";
import { eventKeys, when } from "./eventFilters";
import { EventSubjects } from "./EventsTable";
import { bannableSubjects, banFormPath, listFormPath } from "./prefill";
import { EVENT_DRAWER_TEXT } from "./text";

/** Props of {@link EventDrawer}. */
export interface EventDrawerProps {
  /** The event's id. */
  id: string;
  /** The scope on screen (the forms' scope). */
  scope: string;
  /** Where closing goes: the list, with its query. */
  backTo: string;
}

/** Each ban link's message (the contract's wording). */
const BAN_LABELS = {
  ip: "banIp",
  user: "banUser",
  apiKey: "banApiKey",
} as const satisfies Record<
  ReturnType<typeof bannableSubjects>[number]["kind"],
  keyof typeof EVENT_DRAWER_TEXT.messages
>;

/** A plain record, or `undefined`. */
function recordOf(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** A section of the request: a heading and its content. */
function Part({
  title,
  testId,
  children,
}: {
  /** The heading. */
  title: string;
  /** Its test id. */
  testId: string;
  /** The content. */
  children: ReactNode;
}) {
  return (
    <section
      className="event-sample-part"
      data-testid={testId}
    >
      <h3>{title}</h3>
      {children}
    </section>
  );
}

/**
 * The redacted request (@bunnery/security's `RequestSample`): its method and
 * path, headers, query, body (type, length, fields) and the answer. A
 * sample of another shape is shown as it is.
 */
export function RequestSampleView({ sample }: { sample: unknown }) {
  const t = useText(EVENT_DRAWER_TEXT);
  if (sample === undefined || sample === null) {
    return (
      <p
        className="muted"
        data-testid="event-no-sample"
      >
        {t("noSample")}
      </p>
    );
  }
  const record = recordOf(sample);
  const headers = recordOf(record?.headers);
  if (
    record === undefined ||
    typeof record.method !== "string" ||
    headers === undefined
  ) {
    return (
      <Part
        title={t("recordedSample")}
        testId="event-sample-raw"
      >
        <JsonView
          value={sample}
          label={t("recordedSample")}
          expandDepth={2}
        />
      </Part>
    );
  }
  const query = recordOf(record.query);
  const body = recordOf(record.body);
  const answer = recordOf(record.answer);
  const answerHeaders = recordOf(answer?.headers);
  return (
    <div
      className="event-sample"
      data-testid="event-sample"
    >
      <Part
        title={t("request")}
        testId="event-sample-request"
      >
        <p>
          <code>
            {record.method} {typeof record.path === "string" ? record.path : ""}
          </code>
        </p>
      </Part>
      <Part
        title={t("headers")}
        testId="event-sample-headers"
      >
        <JsonView
          value={headers}
          label={t("requestHeaders")}
        />
      </Part>
      {query === undefined ? null : (
        <Part
          title={t("query")}
          testId="event-sample-query"
        >
          <JsonView
            value={query}
            label={t("requestQuery")}
          />
        </Part>
      )}
      {body === undefined ? null : (
        <Part
          title={t("body")}
          testId="event-sample-body"
        >
          <KeyValue
            items={[
              {
                label: t("type"),
                value: typeof body.type === "string" ? body.type : undefined,
              },
              typeof body.length === "number" && {
                label: t("length"),
                value: t("lengthBytes", { length: body.length }),
              },
              body.truncated === true && {
                label: t("cut"),
                value: t("cutYes"),
              },
            ]}
          />
          {body.fields === undefined ? null : (
            <JsonView
              value={body.fields}
              label={t("requestBody")}
              expandDepth={2}
            />
          )}
        </Part>
      )}
      {answer === undefined ? null : (
        <Part
          title={t("answer")}
          testId="event-sample-answer"
        >
          <KeyValue
            items={[
              {
                label: t("status"),
                value:
                  typeof answer.status === "number"
                    ? String(answer.status)
                    : undefined,
              },
            ]}
          />
          {answerHeaders === undefined ? null : (
            <JsonView
              value={answerHeaders}
              label={t("answerHeaders")}
            />
          )}
          {typeof answer.body === "string" ? (
            <pre
              className="event-answer-body"
              data-testid="event-answer-body"
            >
              {answer.body}
            </pre>
          ) : null}
        </Part>
      )}
    </div>
  );
}

/** The event's fields and its request. */
function EventBody({ event, scope }: { event: EventDetailDto; scope: string }) {
  const t = useText(EVENT_DRAWER_TEXT);
  const canBan = useCan("bans:write");
  const canDraft = useCan("policy:draft");
  const bannable = canBan ? bannableSubjects(event) : [];
  const ip = event.subjects?.ip;
  return (
    <div data-testid="event-detail">
      <KeyValue
        items={[
          { label: t("time"), value: when(event.at) },
          { label: t("service"), value: event.service },
          { label: t("route"), value: event.route },
          { label: t("action"), value: event.action },
          {
            label: t("rule"),
            value:
              event.rule === undefined ? undefined : <code>{event.rule}</code>,
          },
          event.rules !== undefined &&
            event.rules.length > 0 && {
              label: t("rulesHit"),
              value: event.rules.join(", "),
            },
          {
            label: t("dryRun"),
            value: event.dryRun === true ? t("yes") : t("no"),
          },
          { label: t("subjects"), value: <EventSubjects event={event} /> },
          { label: t("country"), value: event.country },
          {
            label: t("asn"),
            value: event.asn === undefined ? undefined : `AS${event.asn}`,
          },
          {
            label: t("status"),
            value:
              event.status === undefined ? undefined : String(event.status),
          },
          {
            label: t("latency"),
            value:
              event.latencyMs === undefined
                ? undefined
                : t("latencyMs", { ms: event.latencyMs }),
          },
          event.sampleRate !== undefined && {
            label: t("sampleRate"),
            value: t("sampleRateValue", {
              every: Math.round(1 / event.sampleRate),
            }),
          },
          { label: t("id"), value: <code>{event.id}</code> },
        ]}
      />
      {bannable.length > 0 || (canDraft && ip !== undefined) ? (
        <ul
          className="event-actions"
          aria-label={t("actions")}
        >
          {bannable.map((subject) => (
            <li key={subject.kind}>
              <Link
                to={banFormPath(scope, subject)}
                data-testid={`event-ban-${subject.kind}`}
              >
                {t(BAN_LABELS[subject.kind])}
              </Link>
            </li>
          ))}
          {canDraft && ip !== undefined ? (
            <li>
              <Link
                to={listFormPath(scope, ip)}
                data-testid="event-list-ip"
              >
                {t("listIp")}
              </Link>
            </li>
          ) : null}
        </ul>
      ) : null}
      <h3>{t("redactedRequest")}</h3>
      <RequestSampleView sample={event.sample} />
    </div>
  );
}

/** See the module's description. */
export function EventDrawer({ id, scope, backTo }: EventDrawerProps) {
  const t = useText(EVENT_DRAWER_TEXT);
  const { client } = useSecurityClient();
  const navigate = useNavigate();
  const detail = useQuery({
    queryKey: eventKeys.detail(id),
    queryFn: ({ signal }) =>
      dataOf(client.get("/analytics/events/:id", { params: { id }, signal })),
  });
  const status = isApiError(detail.error) ? detail.error.status : undefined;
  let body: ReactNode;
  if (detail.isPending) body = <Spinner label={t("loading")} />;
  else if (status === 403) {
    body = (
      <div data-testid="event-no-access">
        <h3>{t("noAccessTitle")}</h3>
        <p>{t("noAccess")}</p>
      </div>
    );
  } else if (status === 404) {
    body = (
      <div data-testid="event-not-found">
        <h3>{t("notFoundTitle")}</h3>
        <p>{t("notFound", { id })}</p>
      </div>
    );
  } else if (detail.isError) {
    body = (
      <ErrorView
        error={detail.error}
        title={t("readFailed")}
        onRetry={() => void detail.refetch()}
      />
    );
  } else {
    body = (
      <EventBody
        event={detail.data}
        scope={scope}
      />
    );
  }
  return (
    <Dialog
      open
      onClose={() => navigate(backTo)}
      title={t("title")}
      size="lg"
      className="event-drawer"
      footer={
        <Link
          to={backTo}
          data-testid="event-close"
        >
          {t("back")}
        </Link>
      }
    >
      {body}
    </Dialog>
  );
}
