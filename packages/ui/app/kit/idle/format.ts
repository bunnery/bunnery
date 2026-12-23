/** The idle popup's time formats. */

/** The countdown as a clock: `0:47`, `12:05`, `1:02:03`. */
export function formatCountdown(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3_600);
  const minutes = Math.floor((total % 3_600) / 60);
  const rest = total % 60;
  const ss = String(rest).padStart(2, "0");
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${ss}`
    : `${minutes}:${ss}`;
}

/** The time left as a sentence for screen readers: `47 seconds left.`, `1 minute left.`, `2 minutes 5 seconds left.` */
export function spokenTimeLeft(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const unit = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
  if (total < 60) return `${unit(total, "second")} left.`;
  const hours = Math.floor(total / 3_600);
  const minutes = Math.floor((total % 3_600) / 60);
  const rest = total % 60;
  const parts = [
    hours > 0 ? unit(hours, "hour") : "",
    minutes > 0 ? unit(minutes, "minute") : "",
    rest > 0 ? unit(rest, "second") : "",
  ].filter(Boolean);
  return `${parts.join(" ")} left.`;
}

/** The moments the popup announces the time again, seconds (plan §9.1). */
export const ANNOUNCE_AT: readonly number[] = [30, 10];

/**
 * What the popup's polite live region says: nothing until the countdown
 * reaches a moment in {@link ANNOUNCE_AT} that came after the popup opened,
 * then that moment until the next. The text changes twice at most, so a
 * screen reader hears it at 30 and at 10 seconds, never every second.
 */
export function announcement(openedAt: number, secondsLeft: number): string {
  const due = ANNOUNCE_AT.filter((at) => openedAt > at && secondsLeft <= at).at(
    -1,
  );
  return due === undefined ? "" : `${due} seconds left.`;
}

/** A length of time in words, to the second: `15 minutes`, `1 hour 30 minutes`, `1 minute 30 seconds`. */
export function durationWords(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1_000));
  const hours = Math.floor(total / 3_600);
  const minutes = Math.floor((total % 3_600) / 60);
  const seconds = total % 60;
  const unit = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
  const parts = [
    hours > 0 ? unit(hours, "hour") : "",
    minutes > 0 ? unit(minutes, "minute") : "",
    seconds > 0 ? unit(seconds, "second") : "",
  ].filter(Boolean);
  return parts.length === 0 ? "0 seconds" : parts.join(" ");
}

/** What the placeholders stand for. */
export interface IdleTextValues {
  /** The UI's title (`{app}`). */
  app: string;
  /** The timeout in words (`{duration}`, from `GET /session`'s `idle.timeoutMs`), "a while" when the page has not seen it. */
  duration?: string;
}

/** `template` with its placeholders filled; an unknown one is left as written. */
export function fillIdleText(template: string, values: IdleTextValues): string {
  return template.replaceAll(/\{(app|duration)\}/g, (whole, name: string) =>
    name === "app" ? values.app : (values.duration ?? whole),
  );
}
