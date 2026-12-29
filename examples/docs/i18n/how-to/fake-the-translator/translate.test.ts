import { expect, test } from "bun:test";
import { fakeTranslator, memoryStore } from "@bunnery/i18n/testing";
import { SHOP } from "./messages";
import { createShopI18n } from "./shop";

test("a missing German message is machine-translated", async () => {
  const i18n = createShopI18n({ translate: fakeTranslator() });
  await i18n.ready("de");
  const { t } = i18n.forLocale("de");
  expect(t(SHOP.heading)).toBe("de: Your basket");
  expect(t(SHOP.hello, { name: "Ada" })).toBe("de: Hello Ada");
  expect(i18n.provenance("de", "shop.heading")?.translator).toBe("fake");
  i18n.close();
});

test("a translation that renames its argument is refused", async () => {
  // A service that translates {name} as {nom}: the English shows instead.
  const i18n = createShopI18n({
    translate: fakeTranslator(({ enValue }) =>
      enValue.replace("{name}", "{nom}"),
    ),
  });
  await i18n.ready("de");
  expect(i18n.forLocale("de").t(SHOP.hello, { name: "Ada" })).toBe("Hello Ada");
  i18n.close();
});

test("a second server reads the store and calls no translator", async () => {
  const store = memoryStore();
  const first = createShopI18n({ translate: fakeTranslator(), store });
  await first.ready("de");
  first.close();

  let calls = 0;
  const second = createShopI18n({
    translate: fakeTranslator((request) => {
      calls++;
      return `again: ${request.enValue}`;
    }),
    store,
  });
  await second.ready("de");
  expect(second.forLocale("de").t(SHOP.pay)).toBe("de: Pay now");
  expect(calls).toBe(0);
  second.close();
});
