import type { Translation } from "./i18n";
import type { EnMessages } from "./en";
/** A fixture translation, typed against the English keys (a missing key fails the check). */
export const fr = {
  greeting: "Bonjour {name}",
  jobs: "{count, plural, =0 {Aucune tâche} one {# tâche} other {# tâches}} dans {queue}",
  state: "{state, select, failed {Nouvel essai} dead {Abandonnée} other {En attente}}",
  ran: "Exécutée le {when, date, medium}",
  place: "{n, selectordinal, one {#re} other {#e}} tentative",
  plain: "Aller au contenu",
} satisfies Translation<EnMessages>;
