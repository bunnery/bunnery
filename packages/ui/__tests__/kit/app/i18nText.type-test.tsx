/**
 * Compile-time checks of the screens' side of the message layer:
 * `defineMessages` keeps each message's literal, and `useText`'s `t()` and
 * `t.rich()` refuse a wrong key, a missing or wrong argument, and a tagged
 * message without its renderers. Read by `bun run check`; each
 * `@ts-expect-error` is a negative control (an unused one fails, TS2578).
 */
import type { ReactNode } from "react";
import { defineMessages, getText, useText } from "../../../app/kit/i18n";

const runnersText = defineMessages("jobs.runners", {
  title: "Runners",
  killed:
    "{count, plural, one {# run killed} other {# runs killed}} on {runner}",
  help: "Read <link>how runners start</link> first.",
});

/** The guide link of the rich message. */
function runnersLink(children: ReactNode): ReactNode {
  return <a href="#runners">{children}</a>;
}

/** A screen using the catalogue as screens do. */
export function Screen(): ReactNode {
  const t = useText(runnersText);
  const title: string = t("title");
  const killed: string = t("killed", { count: 2, runner: "r-1" });
  const help: ReactNode = t.rich("help", { link: runnersLink });

  // @ts-expect-error there is no message with this key
  t("titel");
  // @ts-expect-error the arguments of `killed` are missing
  t("killed");
  // @ts-expect-error `count` is a number
  t("killed", { count: "2", runner: "r-1" });
  // @ts-expect-error `runner` is missing
  t("killed", { count: 2 });
  // @ts-expect-error a message with tags needs t.rich
  t("help");
  // @ts-expect-error t.rich needs a renderer for `link`
  void t.rich("help", {});

  return (
    <p>
      {title} {killed} {help}
    </p>
  );
}

// Outside React, the same types.
const text = getText(runnersText);
text("killed", { count: 1, runner: "r" });
// @ts-expect-error `runner` is missing
text("killed", { count: 1 });
