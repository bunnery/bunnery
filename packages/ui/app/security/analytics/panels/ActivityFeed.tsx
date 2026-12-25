/**
 * The activity feed (ui.md §7, PR-U2): the latest decisions, as the live
 * stream sends them (each stripped to the reader's rights by the server:
 * a viewer's carry no account subject and never a sample), the last 200
 * kept. It pauses while the pointer or focus is on it, counting what
 * arrived ("N new"), and resumes on leaving. Each row opens the event in
 * U3's detail view (`/events/:id`). A compact list beside the top
 * offenders (layout PR 5a), not a table: each decision is its time, its
 * action, its subject and where it happened.
 */
import type {
  LiveEventMessageDto,
  LiveMoreDto,
} from "@bunnery/security/control/contract";
import { useRef, useState } from "react";
import { Button } from "../../../kit/components/Button";
import type { BadgeTone } from "../../../kit/components/Badge";
import { Badge } from "../../../kit/components/Badge";
import { formatTime } from "../../../kit/charts/chart";
import { useFormat, useText } from "../../../kit/i18n";
import { dataOf } from "../../api/client";
import { useLiveMessages, useLiveTopic } from "../../live/hooks";
import { Subject } from "../../components/Subject";
import { Link } from "../../router";
import { actionGroup } from "../actions";
import { Panel } from "../Panel";
import { usePanelQuery } from "../usePanelQuery";
import { actionText } from "../../actionText";
import { ACTIVITY_FEED_TEXT } from "./activityFeedText";

/** An event as the feed shows it. */
type FeedEvent = LiveEventMessageDto["event"];

/** A badge's tone per action group. */
const ACTION_TONE: Readonly<Record<ReturnType<typeof actionGroup>, BadgeTone>> =
  {
    allow: "success",
    log: "neutral",
    delay: "warning",
    challenge: "info",
    block: "danger",
  };

/** The most events the feed keeps. */
const FEED_LIMIT = 200;

/** An event's subject as a cell: the address, or an account's key when the reader may see it. */
function SubjectCell({ event }: { event: FeedEvent }) {
  const t = useText(ACTIVITY_FEED_TEXT);
  const subjects = event.subjects ?? {};
  const kind = (["ip", "user", "apiKey", "username"] as const).find(
    (name) => subjects[name] !== undefined,
  );
  return kind === undefined ? (
    <>{t("none")}</>
  ) : (
    <Subject
      kind={kind}
      value={subjects[kind]!}
      {...(event.country === undefined ? {} : { country: event.country })}
      {...(event.asn === undefined ? {} : { asn: event.asn })}
    />
  );
}

/** See the module's description. */
export function ActivityFeed() {
  const t = useText(ACTIVITY_FEED_TEXT);
  const f = useFormat();
  const initial = usePanelQuery(
    "feed.initial",
    async (c) =>
      await dataOf(
        c.client.get("/analytics/events", {
          query: { scope: c.scope, limit: 50 },
          ...(c.signal === undefined ? {} : { signal: c.signal }),
        }),
      ),
    { liveMs: 300_000 },
  );
  const [arrived, setArrived] = useState<FeedEvent[]>([]);
  const [held, setHeld] = useState<FeedEvent[]>([]);
  const [more, setMore] = useState(0);
  const paused = useRef(false);
  const [isPaused, setPaused] = useState(false);
  useLiveTopic("events");
  useLiveMessages(["event", "more", "$gap"], (data) => {
    const message = data as Partial<LiveEventMessageDto & LiveMoreDto>;
    if (message.event !== undefined) {
      const event = message.event;
      if (paused.current)
        setHeld((current) => [event, ...current].slice(0, FEED_LIMIT));
      else setArrived((current) => [event, ...current].slice(0, FEED_LIMIT));
    } else if (typeof message.count === "number") {
      const count = message.count;
      setMore((total) => total + count);
    } else {
      // A gap: the resume point is gone; read the latest again.
      void initial.refetch();
    }
  });
  const pause = (on: boolean) => {
    paused.current = on;
    setPaused(on);
    if (!on && held.length > 0) {
      setArrived((current) => [...held, ...current].slice(0, FEED_LIMIT));
      setHeld([]);
    }
  };
  return (
    <Panel
      title={t("title")}
      loadingLabel={t("loading")}
      testId="panel-feed"
      states={[initial]}
      actions={
        held.length > 0 ? (
          <Button
            variant="ghost"
            onClick={() => pause(false)}
          >
            {t("newCount", { count: held.length })}
          </Button>
        ) : null
      }
    >
      {() => {
        const seen = new Set<string>();
        const events = [...arrived, ...initial.data!.items]
          .filter((event) =>
            seen.has(event.id) ? false : (seen.add(event.id), true),
          )
          .slice(0, FEED_LIMIT);
        if (events.length === 0)
          return <p className="chart-empty">{t("empty")}</p>;
        return (
          <div
            className="feed"
            data-paused={isPaused}
            onMouseEnter={() => pause(true)}
            onMouseLeave={() => pause(false)}
            onFocus={() => pause(true)}
            onBlur={(event) => {
              if (
                !event.currentTarget.contains(
                  event.relatedTarget as Node | null,
                )
              )
                pause(false);
            }}
          >
            {more > 0 ? (
              <p className="panel-note">{t("more", { count: more })}</p>
            ) : null}
            <ol
              className="feed-list"
              aria-label={t("listLabel")}
            >
              {events.map((event) => (
                <li
                  key={event.id}
                  className="feed-item"
                  data-testid="feed-row"
                >
                  <div className="feed-item-head">
                    <Link to={`/events/${encodeURIComponent(event.id)}`}>
                      {formatTime(event.at, f.locale)}
                    </Link>
                    <Badge tone={ACTION_TONE[actionGroup(event.action)]}>
                      {actionText(event.action)}
                    </Badge>
                  </div>
                  <div className="feed-item-subject">
                    <SubjectCell event={event} />
                  </div>
                  <div className="feed-item-where">
                    <span>{event.service}</span>
                    {event.route === undefined ? null : (
                      <span className="mono">{event.route}</span>
                    )}
                    {event.rule === undefined ? null : (
                      <span className="mono">{event.rule}</span>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          </div>
        );
      }}
    </Panel>
  );
}
