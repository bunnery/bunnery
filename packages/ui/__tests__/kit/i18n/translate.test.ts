/**
 * The translator: the lookup order along its layers, a refused
 * translation (warned once, the next layer used), isolation of values in a
 * right-to-left locale only, rich parts, plural and select selection.
 */
import { describe, expect, it } from "bun:test";
import {
  createTranslator,
  ISOLATE_END,
  ISOLATE_START,
  translationProblem,
} from "../../../lib/kit/browser/i18n/translate";

const JOBS =
  "{count, plural, =0 {No jobs} one {# job} other {# jobs}} in {queue}";

describe("createTranslator", () => {
  it("uses the English given when no layer has the key", () => {
    const t = createTranslator({ locale: "en" });
    expect(t.text("a.b.jobs", JOBS, { count: 0, queue: "mail" })).toBe(
      "No jobs in mail",
    );
    expect(t.text("a.b.jobs", JOBS, { count: 1, queue: "mail" })).toBe(
      "1 job in mail",
    );
    expect(t.text("a.b.jobs", JOBS, { count: 12345, queue: "mail" })).toBe(
      "12,345 jobs in mail",
    );
  });

  it("looks a key up in its layers, most specific first", () => {
    const t = createTranslator({
      locale: "pt-BR",
      layers: [
        { "a.b.x": "host pt-BR" },
        { "a.b.x": "built pt-BR", "a.b.y": "built pt-BR y" },
        { "a.b.z": "host pt" },
      ],
    });
    expect(t.text("a.b.x", "English x")).toBe("host pt-BR");
    expect(t.text("a.b.y", "English y")).toBe("built pt-BR y");
    expect(t.text("a.b.z", "English z")).toBe("host pt");
    expect(t.text("a.b.w", "English w")).toBe("English w");
  });

  it("refuses a translation with an unknown argument or tag, or that does not parse, once, and goes on", () => {
    const warnings: string[] = [];
    const t = createTranslator({
      locale: "fr",
      layers: [
        { "a.b.x": "Bonjour {nom}" },
        { "a.b.x": "Bonjour {name}" },
        { "a.b.y": "{oops" },
      ],
      warn: (message) => warnings.push(message),
    });
    expect(t.text("a.b.x", "Hello {name}", { name: "Ada" })).toBe(
      "Bonjour Ada",
    );
    expect(t.text("a.b.x", "Hello {name}", { name: "Ada" })).toBe(
      "Bonjour Ada",
    );
    expect(t.text("a.b.y", "Plain")).toBe("Plain");
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toContain(
      "the fr message a.b.x is not used: it names {nom}",
    );
    expect(warnings[1]).toContain("a.b.y is not used");
  });

  it("isolates interpolated values in a right-to-left locale only", () => {
    const ar = createTranslator({ locale: "ar" });
    expect(
      ar.text("k", "Queue {queue}: {n, number}", {
        queue: "checkout-api",
        n: 3,
      }),
    ).toBe(
      `Queue ${ISOLATE_START}checkout-api${ISOLATE_END}: ${new Intl.NumberFormat("ar").format(3)}`,
    );
    const en = createTranslator({ locale: "en" });
    expect(en.text("k", "Queue {queue}", { queue: "checkout-api" })).toBe(
      "Queue checkout-api",
    );
    expect(ar.dir).toBe("rtl");
    expect(en.dir).toBe("ltr");
  });

  it("renders a rich message's tags and isolated values through the renderer", () => {
    const render = {
      tag: (name: string, children: readonly (string | object)[]) => ({
        name,
        children,
      }),
      isolate: (value: string) => ({ bdi: value }),
    };
    const en = createTranslator({ locale: "en" });
    expect(
      en.rich("k", "Run <code>{cmd}</code> now", { cmd: "ls" }, render),
    ).toEqual(["Run ", { name: "code", children: ["ls"] }, " now"]);
    const he = createTranslator({ locale: "he" });
    expect(
      he.rich("k", "Run <code>{cmd}</code>", { cmd: "ls" }, render),
    ).toEqual(["Run ", { name: "code", children: [{ bdi: "ls" }] }]);
  });

  it("selects plurals by the locale's rules and selects by value", () => {
    const ar = createTranslator({ locale: "ar" });
    const message =
      "{n, plural, zero {z} one {o} two {t} few {f} many {m} other {x}}";
    expect(
      [0, 1, 2, 3, 11, 100].map((n) => ar.text("k", message, { n })),
    ).toEqual(["z", "o", "t", "f", "m", "x"]);
    const en = createTranslator({ locale: "en" });
    const select = "{s, select, failed {Retrying} other {Waiting}}";
    expect(en.text("s", select, { s: "failed" })).toBe("Retrying");
    expect(en.text("s", select, { s: "anything" })).toBe("Waiting");
    expect(
      en.text(
        "o",
        "{n, selectordinal, one {#st} two {#nd} few {#rd} other {#th}}",
        { n: 22 },
      ),
    ).toBe("22nd");
  });

  it("formats dates in ICU's named styles", () => {
    const en = createTranslator({ locale: "en" });
    const at = Date.UTC(2026, 11, 24, 12);
    expect(en.text("d", "{at, date, medium}", { at })).toBe(
      new Intl.DateTimeFormat("en", {
        month: "short",
        day: "numeric",
        year: "numeric",
      }).format(at),
    );
  });
});

describe("translationProblem", () => {
  it("accepts a translation using fewer arguments, refuses more", () => {
    expect(
      translationProblem("Hi {name} in {queue}", "Salut {name}"),
    ).toBeUndefined();
    expect(translationProblem("Hi {name}", "Salut {nom}")).toContain("{nom}");
    expect(translationProblem("Hi <b>x</b>", "Salut <i>x</i>")).toContain(
      "<i>",
    );
    expect(translationProblem("Hi", "Salut {")).toContain('in "Salut {"');
  });
});
