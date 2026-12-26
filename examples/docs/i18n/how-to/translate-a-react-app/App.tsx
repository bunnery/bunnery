import { useLocale, useText } from "@bunnery/i18n/react";
import { SHOP } from "./messages";

/** The basket, in the reader's language. */
function Basket({ count }: { count: number }) {
  const t = useText(SHOP);
  const terms = t.rich("terms", {
    link: (words) => <a href="/terms">{words}</a>,
  });
  return (
    <section>
      <h1>{t("hello", { name: "Ada" })}</h1>
      <p>{t("basket", { count })}</p>
      <p>{terms}</p>
    </section>
  );
}

/** A menu of the languages offered, which remembers the choice. */
function LanguagePicker() {
  const { locale, locales, setLocale } = useLocale();
  return (
    <select
      aria-label="Language"
      value={locale}
      onChange={(event) => setLocale(event.target.value)}
    >
      {locales.map((tag) => (
        <option
          key={tag}
          value={tag}
        >
          {tag}
        </option>
      ))}
    </select>
  );
}

export function App() {
  return (
    <>
      <LanguagePicker />
      <Basket count={3} />
    </>
  );
}
