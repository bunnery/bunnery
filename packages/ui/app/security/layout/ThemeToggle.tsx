/** Cycles the colour theme (system, light, dark) and remembers it. */
import type { UiTheme } from "../../../lib/security/browser/config.ts";
import { useState } from "react";
import { Button } from "../../kit/components/Button";
import { useUiConfig } from "../context";
import { applyTheme, initialTheme, nextTheme, storeTheme } from "../theme";
import { useUiRoot } from "../../kit/frame";
import { useText } from "../../kit/i18n";
import { LAYOUT_TEXT } from "./text";

/** Each theme's message key. */
const THEME_KEYS = {
  system: "themeSystem",
  light: "themeLight",
  dark: "themeDark",
} as const satisfies Readonly<
  Record<UiTheme, keyof typeof LAYOUT_TEXT.messages>
>;

/** See the module's description. */
export function ThemeToggle() {
  const config = useUiConfig();
  const root = useUiRoot();
  const [theme, setTheme] = useState<UiTheme>(() => initialTheme(config.theme));
  const next = nextTheme(theme);
  const t = useText(LAYOUT_TEXT);
  const name = t(THEME_KEYS[theme]);
  return (
    <Button
      variant="ghost"
      size="sm"
      className="theme-toggle"
      aria-label={t("themeLabel", { theme: name, next: t(THEME_KEYS[next]) })}
      onClick={() => {
        setTheme(next);
        storeTheme(next);
        applyTheme(next, root);
      }}
    >
      <span aria-hidden="true">{t("themePrefix")}</span> {name}
    </Button>
  );
}
