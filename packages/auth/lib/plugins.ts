/**
 * Which better-auth plugins an instance was made with, read from its
 * options and never changed.
 */
import { isArray, isObject } from "@bunnery/common/lib/utils/native";
import type { AuthInstance } from "./types";

/**
 * Whether `auth` was made with the plugin whose `id` is `id`. The list is
 * read as given: an entry that is not a plugin is skipped.
 */
export function hasPlugin(
  auth: Pick<AuthInstance, "options">,
  id: string,
): boolean {
  const plugins = readPluginIds(auth.options.plugins);
  return plugins.includes(id);
}

/** The `id` of each plugin in a better-auth `plugins` list (none when it is not a list). */
export function readPluginIds(plugins: unknown): string[] {
  if (!isArray(plugins)) return [];
  const ids: string[] = [];
  for (const plugin of plugins) {
    if (isObject(plugin) && "id" in plugin && typeof plugin.id === "string") {
      ids.push(plugin.id);
    }
  }
  return ids;
}

/** The options object of `auth`'s plugin whose `id` is `id`, or `undefined` (no such plugin, or no options). */
export function readPluginOptions(
  auth: Pick<AuthInstance, "options">,
  id: string,
): object | undefined {
  for (const plugin of auth.options.plugins ?? []) {
    if (isObject(plugin) && "id" in plugin && plugin.id === id) {
      const options = "options" in plugin ? plugin.options : undefined;
      return isObject(options) ? options : undefined;
    }
  }
  return undefined;
}
