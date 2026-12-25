import type { NavEntry, NavItem } from "./nav";
import { useMemo } from "react";
import { useUiConfig } from "../context";
import { useCanFn, useMeta } from "../meta/hooks";
import { buildNav } from "./nav";
import { useSectionLabel } from "./sectionLabel";

/** `items` with each label in the locale shown. */
function labelled(
  items: readonly NavEntry[],
  label: (id: NavEntry["id"]) => string,
): NavItem[] {
  return items.map(({ children, ...item }) => ({
    ...item,
    label: label(item.id),
    ...(children ? { children: labelled(children, label) } : {}),
  }));
}

/** The nav entries for this caller (see {@link buildNav}), named in the locale shown. */
export function useNav(): NavItem[] {
  const meta = useMeta();
  const can = useCanFn();
  const { sections } = useUiConfig();
  const label = useSectionLabel();
  return useMemo(
    () => labelled(buildNav({ meta, sections, can }), label),
    [meta, sections, can, label],
  );
}
