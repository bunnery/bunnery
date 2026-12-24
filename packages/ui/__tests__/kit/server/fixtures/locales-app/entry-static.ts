// The negative control of the language rows: the French messages imported
// statically, which puts them in the entry.
import french from "./locales/locale.fr.ts";

export const LOADERS = { fr: () => Promise.resolve({ default: french }) };
