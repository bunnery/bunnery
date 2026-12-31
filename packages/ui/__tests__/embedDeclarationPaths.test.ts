/**
 * The docs embed's generated declarations name each other with `/` between
 * segments on every system: an import specifier and a source map's
 * `sources` are URL-shaped, so the `..\` that Windows' `relative()` gives
 * would ship broken declarations from a Windows build.
 */
import { posix, win32 } from "node:path";
import { describe, expect, it } from "bun:test";
import { mapSourceFor, specifierTo } from "../scripts/build-declarations-embed";

describe("the docs embed's declaration paths", () => {
  it("are / specifiers from Windows' paths", () => {
    const from = "D:\\a\\ui\\dts\\app\\docs\\embed.d.ts";
    expect(specifierTo(from, "D:\\a\\ui\\dts\\kit\\theme.d.ts", win32)).toBe(
      "../../kit/theme.js",
    );
    expect(
      specifierTo(from, "D:\\a\\ui\\dts\\app\\docs\\screens\\x.d.ts", win32),
    ).toBe("./screens/x.js");
    // The negative control: Windows' `relative()` as it comes.
    expect(
      win32.relative(win32.dirname(from), "D:\\a\\ui\\dts\\kit\\theme.d.ts"),
    ).toBe("..\\..\\kit\\theme.d.ts");
  });

  it("are / map sources from Windows' paths", () => {
    expect(
      mapSourceFor(
        "D:\\a\\ui\\dts\\app\\docs\\embed.d.ts",
        "D:\\t\\work\\app\\docs\\embed.d.ts",
        "../../../../a/ui/app/docs/embed.ts",
        win32,
      ),
    ).toBe("../../../app/docs/embed.ts");
  });

  it("answer as they did on POSIX systems", () => {
    expect(
      specifierTo("/p/ui/dts/app/docs/embed.d.ts", "/p/ui/dts/kit/theme.d.ts"),
    ).toBe(posix.relative("/p/ui/dts/app/docs", "/p/ui/dts/kit/theme.js"));
    expect(
      specifierTo("/p/ui/dts/app/docs/embed.d.ts", "/p/ui/dts/app/docs/x.d.ts"),
    ).toBe("./x.js");
    expect(
      mapSourceFor(
        "/p/ui/dts/app/docs/embed.d.ts",
        "/t/work/app/docs/embed.d.ts",
        "../../../../p/ui/app/docs/embed.ts",
      ),
    ).toBe("../../../app/docs/embed.ts");
  });
});
