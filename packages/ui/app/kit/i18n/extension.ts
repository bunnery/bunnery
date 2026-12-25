/**
 * What a mount's (or an embed's) source functions and app `i18n` add to the
 * provider's loads: the app's locale chain, its messages under the host's
 * own, its changes, and the source functions' messages. Only the mounts
 * reach this module (through `options.ts`), so a served page, which never
 * has either, does not carry it. Nothing runs at load.
 */
import type { MessageLayer } from "../../../lib/kit/browser/i18n/translate.ts";
import type { Follow, LoadExtension } from "./provider";
import type { MountLanguageSource } from "./options";

/** The provider's {@link LoadExtension} for a mount's `source`. */
export function loadExtension(source: MountLanguageSource): LoadExtension {
  const app = source.i18n;
  const functions = source.sources;
  const { machineTranslation } = source;
  /** The locales whose whole catalogue was asked for (`"ahead"`). */
  const ahead = new Set<string>();
  return {
    chainOf: (locale) =>
      app === undefined ? undefined : app.internals.chainOf(locale),
    begin(locale, chain, host, pending) {
      // The code that calls source functions and follows the app, loaded
      // on demand, so a mount without them does not carry it.
      const helpers = import("./sources");
      let follow: Follow | undefined;
      if (app !== undefined) {
        // Starts its loads, and has it tell this locale's changes.
        app.instance.forLocale(locale);
        const loaded = app.internals.loaded(locale);
        pending.push(
          loaded,
          helpers.then((module) => {
            follow = (translator, layers) =>
              module.followed(
                translator,
                layers,
                app,
                machineTranslation !== "off",
              );
          }),
        );
        // The whole catalogue, once per locale, after its first load and
        // without holding the render.
        const english = source.english;
        if (
          machineTranslation === "ahead" &&
          english !== undefined &&
          !ahead.has(locale)
        ) {
          ahead.add(locale);
          void Promise.all([helpers, english(), loaded]).then(
            ([module, catalogue]) => {
              module.askAhead(
                app,
                locale,
                catalogue.default,
                host,
                source.builtIn,
              );
            },
            () => {
              // The English did not load: the screens still ask as they show.
              ahead.delete(locale);
            },
          );
        }
      }
      chain.forEach((tag, index) => {
        if (host[index] !== undefined || !Object.hasOwn(functions, tag)) {
          return;
        }
        const fn = functions[tag]!;
        pending.push(
          helpers
            .then((module) => module.loadSourceMessages(fn, tag))
            .then((found) => {
              host[index] = found;
            }),
        );
      });
      return {
        appLayer:
          app === undefined
            ? undefined
            : (tag): MessageLayer | undefined => app.internals.messagesOf(tag),
        follow: () => follow,
      };
    },
    subscribe: (locale, changed) =>
      app?.instance.subscribe((tag) => {
        if (tag === locale) changed();
      }),
  };
}
