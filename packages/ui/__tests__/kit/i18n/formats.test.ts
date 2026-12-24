/**
 * The kit's formatters: each bound to its locale, sizes in binary units with
 * a missing size not shown as zero, durations, relative times with the
 * tolerance for "now", lists and units.
 */
import { describe, expect, it } from "bun:test";
import { createFormats } from "../../../lib/kit/browser/i18n/formats";

describe("createFormats", () => {
  const en = createFormats("en");
  const de = createFormats("de");

  it("formats numbers and percentages in the locale", () => {
    expect(en.number(12_345.5)).toBe("12,345.5");
    expect(de.number(12_345.5)).toBe("12.345,5");
    expect(en.number(0.123_45, { maximumFractionDigits: 2 })).toBe("0.12");
    expect(en.percent(0.256)).toBe("26%");
    expect(en.percent(0.256, 1)).toBe("25.6%");
  });

  it("formats sizes in binary units; a missing one is not zero", () => {
    expect(en.bytes(0)).toBe("0 B");
    expect(en.bytes(912)).toBe("912 B");
    expect(en.bytes(1536)).toBe("1.5 KiB");
    expect(en.bytes(2 * 1024 ** 3)).toBe("2.0 GiB");
    expect(de.bytes(1536)).toBe("1,5 KiB");
    for (const missing of [undefined, null, -1, Number.NaN, Infinity]) {
      expect(en.bytes(missing)).toBe("—");
    }
    expect(en.bytes(undefined, "n/a")).toBe("n/a");
  });

  it("formats durations in their two largest units", () => {
    expect(en.duration(250)).toBe("250ms");
    expect(en.duration(42_000)).toBe("42s");
    expect(en.duration(3_900_000)).toBe("1h 5m");
    expect(en.duration(90_061_000)).toBe("1d 1h");
    expect(en.duration(0)).toBe("0ms");
  });

  it("formats relative times, now within the tolerance", () => {
    const now = Date.UTC(2026, 11, 24, 12);
    expect(en.relative(now - 3 * 60_000, now)).toBe("3m ago");
    expect(en.relative(now + 2 * 3_600_000, now)).toBe("in 2h");
    expect(en.relative(now + 500, now)).toBe("now");
    expect(en.relative(now - 86_400_000, now)).toBe("yesterday");
    expect(en.relative(now + 5_000, now)).toBe("in 5s");
  });

  it("formats dates, times, lists and units", () => {
    const at = Date.UTC(2026, 11, 24, 12);
    expect(en.date(at, "short")).toBe(
      new Intl.DateTimeFormat("en", { dateStyle: "short" }).format(at),
    );
    expect(en.time(at)).toBe(
      new Intl.DateTimeFormat("en", { timeStyle: "short" }).format(at),
    );
    expect(en.dateTime(at)).toBe(
      new Intl.DateTimeFormat("en", {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(at),
    );
    expect(en.list(["a", "b", "c"])).toBe("a, b, and c");
    expect(de.list(["a", "b", "c"])).toBe("a, b und c");
    expect(en.list(["a", "b"], "disjunction")).toBe("a or b");
    expect(en.unit(5, "second")).toBe("5 sec");
    expect(en.unit(5, "second", "long")).toBe("5 seconds");
  });
});
