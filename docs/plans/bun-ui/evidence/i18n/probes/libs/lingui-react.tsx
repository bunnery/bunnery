/** @lingui/react: the provider and useLingui, over compiled catalogues. */
import { i18n } from "@lingui/core";
import { I18nProvider, useLingui } from "@lingui/react";
import compiled from "./lingui-compiled.json";
i18n.load("en", compiled as never);
i18n.activate("en");
function Greeting() {
  const { _ } = useLingui();
  return <p>{_("jobs", { count: 2, queue: "mail" })} {_("greeting", { name: "Ada" })}</p>;
}
export function Demo() {
  return <I18nProvider i18n={i18n}><Greeting /></I18nProvider>;
}
