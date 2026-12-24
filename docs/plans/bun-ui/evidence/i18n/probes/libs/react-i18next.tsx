/** react-i18next over i18next: the provider and useTranslation. */
import i18next from "i18next";
import { I18nextProvider, initReactI18next, useTranslation } from "react-i18next";
const en = { greeting: "Hello {{name}}", jobs_one: "{{count}} job in {{queue}}", jobs_other: "{{count}} jobs in {{queue}}", plain: "Skip to content" };
const instance = i18next.createInstance();
await instance.use(initReactI18next).init({ lng: "en", resources: { en: { translation: en } } });
function Greeting() {
  const { t } = useTranslation();
  return <p>{t("jobs", { count: 2, queue: "mail" })} {t("greeting", { name: "Ada" })}</p>;
}
export function Demo() {
  return <I18nextProvider i18n={instance}><Greeting /></I18nextProvider>;
}
