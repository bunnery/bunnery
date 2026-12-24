/** The own layer's React binding: a context and a hook, re-rendering on a locale switch. */
import { createContext, use, useMemo, useState, type ReactNode } from "react";
import { createTranslator, type Catalogue, type Translator } from "./i18n";
import { en } from "./en";
const I18nContext = createContext<Translator<typeof en> | null>(null);
export function I18nProvider<M extends Catalogue>({ locale, messages, children }: { locale: string; messages?: Partial<Record<keyof typeof en, string>>; children: ReactNode }) {
  const value = useMemo(() => createTranslator(locale, en, messages ?? {}), [locale, messages]);
  return <I18nContext value={value}>{children}</I18nContext>;
}
export function useT() {
  const value = use(I18nContext);
  if (!value) throw new Error("useT needs an I18nProvider");
  return value.t;
}
export function Demo() {
  const [locale] = useState("en");
  return <I18nProvider locale={locale}><Greeting /></I18nProvider>;
}
function Greeting() {
  const t = useT();
  return <p>{t("jobs", { count: 2, queue: "mail" })}</p>;
}
