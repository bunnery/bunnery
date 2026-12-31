import { i18n } from "./i18n";
import { MAIL } from "./messages";

// No wait: the French file has not been read yet.
const { t } = i18n.forLocale("fr");
console.log(t(MAIL.subject, { order: "A-1042" }));
i18n.close();
