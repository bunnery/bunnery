/**
 * The sessions page's device reader (`app/auth/account/device.ts`) on real
 * `User-Agent` strings: the browsers that also say "Chrome" or "Safari" are
 * told apart, and what names nothing is `null`.
 */
import { describe, expect, it } from "bun:test";
import { deviceOf } from "../../../app/auth/account/device";

const AGENTS: readonly (readonly [string, string | null, string | null])[] = [
  [
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
    "Edge",
    "Windows",
  ],
  [
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "Chrome",
    "macOS",
  ],
  [
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15",
    "Safari",
    "macOS",
  ],
  [
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
    "Chrome",
    "Android",
  ],
  [
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1",
    "Chrome",
    "iPhone",
  ],
  [
    "Mozilla/5.0 (X11; Linux x86_64; rv:134.0) Gecko/20100101 Firefox/134.0",
    "Firefox",
    "Linux",
  ],
  [
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 OPR/116.0.0.0",
    "Opera",
    "Windows",
  ],
  ["curl/8.5.0", null, null],
];

describe("the device reader", () => {
  for (const [agent, browser, system] of AGENTS) {
    it(`reads ${browser ?? "nothing"} on ${system ?? "nothing"}`, () => {
      expect(deviceOf(agent)).toEqual({ browser, system });
    });
  }

  it("reads nothing from no agent", () => {
    expect(deviceOf(null)).toEqual({ browser: null, system: null });
    expect(deviceOf(undefined)).toEqual({ browser: null, system: null });
  });
});
