import type { Translation } from "./i18n";
import type { EnMessages } from "./en";
/** A fixture translation (right to left, six plural forms), not reviewed by a translator. */
export const ar = {
  greeting: "مرحبا {name}",
  jobs: "{count, plural, zero {لا وظائف} one {وظيفة واحدة} two {وظيفتان} few {# وظائف} many {# وظيفة} other {# وظيفة}} في {queue}",
  state: "{state, select, failed {إعادة المحاولة} dead {متوقفة} other {في الانتظار}}",
  ran: "نُفذت في {when, date, medium}",
  place: "المحاولة {n, selectordinal, other {#}}",
  plain: "انتقل إلى المحتوى",
} satisfies Translation<EnMessages>;
