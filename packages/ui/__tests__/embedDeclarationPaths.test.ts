/**
 * The docs embed's generated declarations name each other with `/` between
 * segments on every system: an import specifier and a source map's
 * `sources` are URL-shaped, so the `..\` that Windows' `relative()` gives
 * would ship broken declarations from a Windows build.
 */
import { posix, win32 } from "node:path";
import { describe, expect, it } from "bun:test";
import {
  destinationOf,
  isInside,
  mapSourceFor,
  specifierTo,
} from "../scripts/build-declarations-embed";
import { slashed } from "../scripts/build-declarations";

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

describe("where the docs embed's emitted declarations are written", () => {
  const emitted = "C:\\Temp\\ui-embed-dts-x\\out";
  const outDir = "D:\\a\\ui\\dts";

  it("places Windows' paths under app/ and lib/", () => {
    expect(
      destinationOf(
        emitted,
        outDir,
        win32.join(emitted, "app/docs/embed.d.ts"),
        win32,
      ),
    ).toBe("D:\\a\\ui\\dts\\app\\docs\\embed.d.ts");
    expect(
      destinationOf(
        emitted,
        outDir,
        win32.join(emitted, "lib/kit/browser/x.d.ts"),
        win32,
      ),
    ).toBe("D:\\a\\ui\\dts\\kit\\browser\\x.d.ts");
    expect(
      destinationOf(
        emitted,
        outDir,
        win32.join(emitted, "other/x.d.ts"),
        win32,
      ),
    ).toBeNull();
    // The negative control: the `${dir}/` test it had found no Windows path inside.
    const file = win32.join(emitted, "app/docs/embed.d.ts");
    expect(file.startsWith(`${win32.join(emitted, "app")}/`)).toBe(false);
  });

  it("knows inside from a sibling with the same prefix", () => {
    expect(isInside("C:\\out\\app", "C:\\out\\app\\x.d.ts", win32)).toBe(true);
    expect(isInside("C:\\out\\app", "C:\\out\\apps\\x.d.ts", win32)).toBe(
      false,
    );
    expect(isInside("C:\\out\\app", "C:\\out\\app", win32)).toBe(false);
    expect(isInside("C:\\out\\app", "D:\\out\\app\\x.d.ts", win32)).toBe(false);
  });

  it("answers as before on POSIX systems", () => {
    expect(
      destinationOf("/t/out", "/p/ui/dts", "/t/out/app/docs/embed.d.ts"),
    ).toBe("/p/ui/dts/app/docs/embed.d.ts");
    expect(destinationOf("/t/out", "/p/ui/dts", "/t/out/lib/x.d.ts")).toBe(
      "/p/ui/dts/x.d.ts",
    );
    expect(
      destinationOf("/t/out", "/p/ui/dts", "/t/outer/app/x.d.ts"),
    ).toBeNull();
  });
});

describe("a map source tsc wrote as a file: URL", () => {
  // The temporary folder on C:, the package on D:: no relative path reaches
  // across, so TypeScript writes the source as a URL.
  const emitted =
    "C:\\Users\\RUNNER~1\\AppData\\Local\\Temp\\ui-embed-dts-x\\out";
  const file = win32.join(emitted, "app\\docs\\api\\client.d.ts");
  const dest = "D:\\a\\bunnery\\packages\\ui\\dts\\app\\docs\\api\\client.d.ts";
  const url = "file:///D:/a/bunnery/packages/ui/app/docs/api/client.ts";

  it("is made relative to the published map's folder, with /", () => {
    expect(mapSourceFor(dest, file, url, win32)).toBe(
      "../../../../app/docs/api/client.ts",
    );
  });

  it("was joined onto the emitted folder before", () => {
    // The negative control: the code it had, which resolved the URL as a
    // relative path, and the map then named a file on C: that is not there.
    const old = slashed(
      win32.relative(
        win32.dirname(dest),
        win32.resolve(win32.dirname(file), url),
      ),
      "\\",
    );
    expect(old).toStartWith("C:/Users/RUNNER~1/");
    expect(old).toContain("/file:/D:/");
  });

  it("is read the same way on a POSIX system", () => {
    expect(
      mapSourceFor(
        "/p/ui/dts/app/docs/api/client.d.ts",
        "/t/out/app/docs/api/client.d.ts",
        "file:///p/ui/app/docs/api/client.ts",
      ),
    ).toBe("../../../../app/docs/api/client.ts");
  });
});
