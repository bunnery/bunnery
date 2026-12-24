/**
 * The language picker of a served page's header, beside the theme toggle:
 * each offered language under its own name, in its own language. It draws
 * nothing unless the page may choose (more than one language offered, the
 * host left `locale` to `"auto"`, and the choice can be stored), so a mount
 * or an embed, whose host owns the language, never shows it.
 */
import { useI18n, useText } from "./context";
import { autonym } from "./autonym";
import { LOCALE_TEXT } from "./text";

/** See the module's description. */
export function LocalePicker() {
  const i18n = useI18n();
  const t = useText(LOCALE_TEXT);
  if (i18n === null || !i18n.canChoose) {
    return null;
  }
  const label = t("label");
  return (
    <label
      className="locale-picker"
      title={label}
    >
      <svg
        className="locale-picker-icon"
        viewBox="0 0 16 16"
        width="14"
        height="14"
        aria-hidden="true"
        focusable="false"
      >
        <circle
          cx="8"
          cy="8"
          r="6.25"
        />
        <path d="M1.75 8h12.5M8 1.75c1.9 1.7 2.9 3.8 2.9 6.25S9.9 12.55 8 14.25M8 1.75C6.1 3.45 5.1 5.55 5.1 8s1 4.55 2.9 6.25" />
      </svg>
      <select
        className="locale-picker-select"
        aria-label={label}
        data-always-set=""
        value={i18n.locale}
        onChange={(event) => {
          i18n.setLocale(event.target.value);
        }}
      >
        {i18n.locales.map((tag) => (
          <option
            key={tag}
            value={tag}
            lang={tag}
          >
            {autonym(tag)}
          </option>
        ))}
      </select>
    </label>
  );
}
