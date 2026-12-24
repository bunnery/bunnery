// A page with two built-in languages, each a chunk loaded on demand, as a
// UI's generated `locales.gen.ts` makes them.
export const LOADERS = {
  fr: () => import("./locales/locale.fr.ts"),
  "pt-BR": () => import("./locales/locale.pt-BR.ts"),
};
