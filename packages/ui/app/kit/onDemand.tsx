/**
 * Screens loaded on demand, shared by every UI's app (moved from the jobs
 * app for the security UI, PR-U1). Each screen's code (and its stylesheet)
 * is a chunk the bundler splits off, so the first load carries only the
 * shell and the landing screen.
 */
import type { ComponentType, LazyExoticComponent } from "react";
import type {
  MessageArgsParam,
  PlainKeys,
} from "../../lib/kit/browser/i18n/types";
import type { MessageCatalogue } from "./i18n";
import { lazy, Suspense, use } from "react";
import { Spinner } from "./components/Spinner";
import { englishTranslator, I18nContext } from "./i18n/context";

/** The keys of catalogue `M` whose messages have no tags and no arguments: what a label can name. */
export type LabelKeys<M extends Readonly<Record<string, string>>> = {
  [K in PlainKeys<M>]: MessageArgsParam<M[K]> extends [] ? K : never;
}[PlainKeys<M>];

/**
 * A screen's loading label as a message: read at render, in the locale
 * shown, so it follows a change of language.
 */
export interface OnDemandMessage<M extends Readonly<Record<string, string>>> {
  /**
   * The catalogue the label's message is in (`defineMessages`). Only its
   * namespace and English are read, so a catalogue of any keys fits the
   * default `M` that `onDemand<TProps>(…)` leaves in place.
   */
  readonly text: Pick<MessageCatalogue<M>, "namespace" | "messages">;
  /** The message's key: one with no arguments and no tags. */
  readonly key: LabelKeys<M>;
}

/** A loading label: the text itself, or a message read at render. */
export type OnDemandLabel<M extends Readonly<Record<string, string>>> =
  string | OnDemandMessage<M>;

/**
 * Wraps a lazily imported screen in a Suspense boundary with a labelled
 * spinner. A chunk that fails to load (a network blip, a redeploy) throws to
 * the route's `ScreenErrorBoundary`; `React.lazy` would keep that rejection
 * for good, so a failed load swaps in a fresh `lazy()` and "Reload this
 * screen" really fetches the chunk again.
 *
 * `label` is the spinner's text, or a message (`{ text, key }`) read at
 * render in the locale shown.
 */
export function onDemand<
  TProps extends object = Record<string, never>,
  M extends Readonly<Record<string, string>> = Readonly<Record<string, string>>,
>(
  load: () => Promise<ComponentType<TProps>>,
  label: OnDemandLabel<M>,
): ComponentType<TProps> {
  let Screen: LazyExoticComponent<ComponentType<TProps>>;
  const create = () =>
    lazy(async () => {
      try {
        return { default: await load() };
      } catch (error) {
        Screen = create();
        throw error;
      }
    });
  Screen = create();
  // A message's label is read at render, under the provider, so it follows
  // a change of language; text needs no reading.
  const fallback =
    typeof label === "string" ? (
      <Spinner
        label={label}
        showLabel
      />
    ) : (
      <MessageSpinner message={label} />
    );
  function MessageSpinner({ message }: { message: OnDemandMessage<M> }) {
    // What `useText` does for one message: the translator of the locale
    // shown (re-read when it changes), at the catalogue's key. `LabelKeys`
    // holds only keys without arguments, so none are owed.
    const translator = use(I18nContext)?.translator ?? englishTranslator();
    const { namespace, messages } = message.text;
    const text = translator.text(
      `${namespace}.${message.key}`,
      messages[message.key],
    );
    return (
      <Spinner
        label={text}
        showLabel
      />
    );
  }
  function OnDemand(props: TProps) {
    return (
      <Suspense fallback={fallback}>
        <Screen {...props} />
      </Suspense>
    );
  }
  return OnDemand;
}
