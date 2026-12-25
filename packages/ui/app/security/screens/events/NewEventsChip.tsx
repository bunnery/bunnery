/**
 * The "N new — show" chip of an events list (ui.md §5), over
 * {@link useNewEvents}: absent while nothing new arrived.
 */
import type { NewEvents } from "./useNewEvents";
import { Button } from "../../../kit/components/Button";
import { useText } from "../../../kit/i18n";
import { NEW_EVENTS_TEXT } from "./listText";

/** Props of {@link NewEventsChip}. */
export interface NewEventsChipProps {
  /** The count and how to show them. */
  news: NewEvents;
  /** The chip's test id. */
  testId?: string;
}

/** The chip; absent while nothing new arrived. */
export function NewEventsChip({
  news,
  testId = "events-new",
}: NewEventsChipProps) {
  const t = useText(NEW_EVENTS_TEXT);
  if (news.count === 0 && !news.gap) return null;
  return (
    <Button
      size="sm"
      data-testid={testId}
      onClick={news.show}
    >
      {news.count === 0
        ? t("mayHaveArrived")
        : t(news.gap ? "countOrMore" : "count", { count: news.count })}
    </Button>
  );
}
