/** Headless Chrome, for the preview pictures and the browser tests. */
import { which } from "bun";

/** Where Chrome is, if it is installed. `BUN_CHROME_PATH` names another one. */
export const chromePath =
  Bun.env.BUN_CHROME_PATH ??
  ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"]
    .map((name) => which(name))
    .find((path) => path !== null);

/** Opens a window of exactly this size. A narrow one behaves as a phone does. */
export async function openChrome(width: number, height: number) {
  const view = new Bun.WebView({
    width,
    height,
    backend: {
      type: "chrome",
      url: false,
      path: chromePath,
      argv: ["--use-gl=disabled", "--hide-scrollbars"],
    },
  });
  await view.navigate("about:blank");
  await view.cdp("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: width < 600,
  });
  return view;
}
