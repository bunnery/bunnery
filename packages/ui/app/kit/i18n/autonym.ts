/** A language's name for the picker. Nothing runs at load. */

/** A language's name in itself (`"Français"` for `fr`), or the tag when the engine has none. */
export function autonym(tag: string): string {
  try {
    const name = new Intl.DisplayNames([tag], { type: "language" }).of(tag);
    if (name === undefined || name === "") return tag;
    return name.charAt(0).toLocaleUpperCase(tag) + name.slice(1);
  } catch {
    return tag;
  }
}
