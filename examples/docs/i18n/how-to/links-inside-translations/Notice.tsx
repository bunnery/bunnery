import { useText } from "@bunnery/i18n/react";
import { CHECKOUT } from "./messages";

/** The checkout's small print, in the reader's language. */
export function Notice({ name }: { name: string }) {
  const t = useText(CHECKOUT);
  return (
    <>
      <p>
        {t.rich("terms", { link: (words) => <a href="/terms">{words}</a> })}
      </p>
      <p>
        {t.rich("cancel", { b: (words) => <strong>{words}</strong>, name })}
      </p>
    </>
  );
}
