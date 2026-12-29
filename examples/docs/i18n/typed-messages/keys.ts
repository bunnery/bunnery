import { i18n } from "./messages";
import type { MessageKey } from "./messages.gen";

// A menu kept as data: each item names its message by key, and a key that
// is not a message does not compile.
const menu: { href: string; label: MessageKey }[] = [
  { href: "/basket", label: "shop.title" },
];

const { t } = i18n.forLocale("en");
for (const item of menu) console.log(`${item.href}: ${t(item.label)}`);
