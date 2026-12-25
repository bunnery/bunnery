/**
 * The command line's checks of a translation against its English: the
 * plural rule is the one createI18n() and the translator adapters use, so
 * what `translate` writes passes `check`.
 */
import { describe, expect, it } from "bun:test";
import { translationProblems } from "../../lib/cli/check";
import { categoriesOf } from "../../lib/core/check";

const ITEMS = "{count, plural, one {# item} other {# items}}";

describe("translationProblems", () => {
  it("needs the plural categories a count below 200 reaches", () => {
    expect(
      translationProblems(
        "pl",
        "k",
        ITEMS,
        "{count, plural, one {# rzecz} other {# rzeczy}}",
      ),
    ).toEqual(["pl k: {count} has no few, many branch, which pl uses"]);
    expect(
      translationProblems(
        "ar",
        "k",
        ITEMS,
        "{count, plural, one {#} other {#}}",
      ),
    ).toEqual([
      "ar k: {count} has no zero, two, few, many branch, which ar uses",
    ]);
  });

  it("leaves out a category only a million reaches, as createI18n() does", () => {
    for (const locale of ["fr", "es", "it", "pt"]) {
      expect(
        translationProblems(
          locale,
          "k",
          ITEMS,
          "{count, plural, one {# x} other {# xs}}",
        ),
        locale,
      ).toEqual([]);
    }
  });

  it("negative control: the platform does list many for those languages", () => {
    for (const locale of ["fr", "es"]) {
      const all = new Intl.PluralRules(locale).resolvedOptions()
        .pluralCategories;
      expect(all, locale).toContain("many");
      expect(categoriesOf(locale, false), locale).not.toContain("many");
    }
  });

  it("reads a translation's length at its longest: one branch of each plural", () => {
    const english =
      "{count, plural, =0 {None} other {# messages are waiting to be delivered}}";
    const other = "# رسائل تنتظر التسليم إلى المستلمين في أقرب وقت";
    const arabic = `{count, plural, =0 {لا شيء} ${["zero", "one", "two", "few", "many", "other"].map((category) => `${category} {${other}}`).join(" ")}}`;
    // Six branches are past three times the English's length written out.
    expect(arabic.length).toBeGreaterThan(english.length * 3 + 10);
    expect(translationProblems("ar", "k", english, arabic)).toEqual([]);
  });

  it("negative control: one branch past three times the English is named", () => {
    const english = "{count, plural, one {# item} other {# items}}";
    const long = "x".repeat(60);
    expect(
      translationProblems(
        "fr",
        "k",
        english,
        `{count, plural, one {# article} other {${long}}}`,
      ),
    ).toEqual([
      "fr k: 60 characters at its longest, past three times the English (7)",
    ]);
  });
});
