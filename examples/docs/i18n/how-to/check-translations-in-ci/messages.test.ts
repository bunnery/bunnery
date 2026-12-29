import { expect, test } from "bun:test";
import { checkMessages } from "@bunnery/i18n";
import { SHOP } from "./messages";

// Every locales/<locale>.json, read as the app reads it.
const translations: Record<string, string> = {};
for (const file of new Bun.Glob("*.json").scanSync("locales")) {
  translations[file.replace(/\.json$/, "")] = await Bun.file(
    `locales/${file}`,
  ).text();
}

test("every translation fits the English", () => {
  expect(checkMessages([SHOP], translations)).toEqual([]);
});
