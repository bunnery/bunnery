/**
 * The encryption page's smoke check: starts the playground on a free port and
 * uses `/playground/encryption` as a visitor does, in headless Chrome, then
 * stops the playground with SIGINT.
 *
 * ```bash
 * bun playground/encryption-smoke.ts
 * ```
 *
 * - The page and its bundle hold the public key and no private one.
 * - Empty forms are refused beside the field; a message with a file, and a
 *   channel message, arrive both ways; only the plain one is readable on its
 *   way (the page says so from the bytes that the relay kept, and the check
 *   reads those bytes itself).
 * - When the playground does not answer the page says so, and "Try again" works.
 * - No sideways scroll at 390, 768 and 1440 px, no transition with
 *   `prefers-reduced-motion`, and no error on the page.
 * - Without Chrome only the page and its bundle are checked, and it says so
 *   (`BUN_CHROME_PATH` names one).
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";

let failures = 0;
let passes = 0;

/** Records one check. */
function check(label: string, ok: boolean, detail = ""): void {
  if (ok) {
    passes++;
  } else {
    failures++;
    console.log(`  FAIL ${label}${detail === "" ? "" : `: ${detail}`}`);
  }
}

/** The first Chrome that exists, if any. */
const chrome = [
  process.env.BUN_CHROME_PATH ?? "",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
].find((path) => path !== "" && existsSync(path));

const child = Bun.spawn([process.execPath, "index.ts"], {
  cwd: import.meta.dir,
  env: {
    ...process.env,
    PORT: "0",
    PLAYGROUND_INTERVAL_MS: "0",
    PLAYGROUND_SECURITY_INTERVAL_MS: "0",
  },
  stdout: "pipe",
  stderr: "inherit",
});
let output = "";
const reader = (async () => {
  const decoder = new TextDecoder();
  for await (const chunk of child.stdout) {
    output += decoder.decode(chunk, { stream: true });
  }
})();

/** The page's address, once the banner has it. */
async function address(): Promise<string> {
  for (const until = Date.now() + 120_000; Date.now() < until;) {
    const found =
      /Encryption\s+http:\/\/localhost:(\d+)(\/playground\/encryption)/.exec(
        output,
      );
    if (found !== null) return `http://127.0.0.1:${found[1]}${found[2]}`;
    if (child.exitCode !== null) break;
    await Bun.sleep(50);
  }
  throw new Error(`the playground did not start:\n${output}`);
}

/** Chrome's profile: a directory under the playground's ignored `.data/`, removed at the end. */
const data = join(import.meta.dir, ".data");
mkdirSync(data, { recursive: true });
const profile = mkdtempSync(join(data, "encryption-chrome-"));

/** Uses the page in Chrome. */
async function visit(base: string, path: string): Promise<void> {
  const view = new Bun.WebView({
    backend: { type: "chrome", url: false, path, argv: ["--use-gl=disabled"] },
    dataStore: { directory: profile },
    width: 1440,
    height: 900,
  });

  /** What `expression` is in the page. */
  const ask = async (expression: string): Promise<string> =>
    String(await view.evaluate(expression));
  /** Waits until `expression` is true in the page. */
  const until = async (label: string, expression: string): Promise<void> => {
    let ok = false;
    for (const end = Date.now() + 15_000; !ok && Date.now() < end;) {
      ok = (await ask(expression)) === "true";
      if (!ok) await Bun.sleep(50);
    }
    check(label, ok, ok ? "" : await ask("document.body.innerText"));
  };
  /** Types `text` into a field, as a person does. */
  const type = (id: string, text: string) =>
    ask(`(() => {
      const field = document.getElementById(${JSON.stringify(id)});
      field.value = ${JSON.stringify(text)};
      field.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
  /** Presses a button, with the focus on it. */
  const press = (selector: string) =>
    ask(`(() => {
      const button = document.querySelector(${JSON.stringify(selector)});
      button.focus();
      button.click();
    })()`);
  /** Whether both ways are shown below the form `name`. */
  const answered = (name: string): string =>
    `document.querySelectorAll("#out-${name} .way").length === 2 && !document.getElementById("out-${name}").hasAttribute("aria-busy")`;
  /** Checks what is shown of `marker`, and the relay's own copies. */
  const compare = async (name: string, marker: string): Promise<void> => {
    const [plain, sealed] = JSON.parse(
      await ask(`JSON.stringify([...document.querySelectorAll("#out-${name} .way")].map((way) => ({
        verdict: way.querySelector(".verdict b").textContent,
        there: way.querySelector(".there pre").textContent,
        read: way.querySelector("dl").innerText,
      })))`),
    ) as Record<"verdict" | "there" | "read", string>[];
    check(
      `${name}: plain, everybody reads it`,
      plain?.verdict === "Everybody on the way can read it." &&
        plain.there.includes(marker),
      JSON.stringify(plain),
    );
    check(
      `${name}: encrypted, nobody does`,
      sealed?.verdict === "Nobody on the way can read it." &&
        !sealed.there.includes(marker),
      JSON.stringify(sealed),
    );
    check(
      `${name}: the server read it both times`,
      plain?.read.includes(marker) === true && plain.read === sealed?.read,
    );
  };

  try {
    await view.navigate("about:blank");
    await view.cdp("Page.addScriptToEvaluateOnNewDocument", {
      source: `window.problems = [];
        addEventListener("error", (event) => problems.push(event.message));
        addEventListener("unhandledrejection", (event) => problems.push(String(event.reason)));`,
    });
    await view.navigate(base);

    await press("#request button");
    await press("#channel button");
    await until(
      "empty forms are refused beside their fields",
      `["note", "said"].every((id) => document.getElementById(id + "-bad").textContent.startsWith("Write ") && document.getElementById(id).getAttribute("aria-invalid") === "true")`,
    );
    check(
      "and nothing is sent",
      (await ask(`document.querySelectorAll(".empty").length`)) === "2",
    );

    await type("note", 'marker-note "quoted"');
    await ask(`(() => {
      const files = new DataTransfer();
      files.items.add(new File(["marker-in-the-file"], "marker-name.txt", { type: "text/plain" }));
      const field = document.getElementById("file");
      field.files = files.files;
      field.dispatchEvent(new Event("input", { bubbles: true }));
    })()`);
    await press("#request button");
    await until("a message with a file is sent", answered("request"));
    await compare("request", "marker-name.txt");
    await compare("request", "marker-note");

    await type("said", "marker-said");
    await press("#channel button");
    await until("a channel message is sent", answered("channel"));
    await compare("channel", "marker-said");

    await ask(
      `(() => { window.real = fetch; window.fetch = () => Promise.reject(new TypeError("Failed to fetch")); })()`,
    );
    await press("#request button");
    await until(
      "a playground that does not answer is an error",
      `document.querySelector("#out-request .failed")?.textContent.includes("does not answer") === true`,
    );
    await ask(`(() => { window.fetch = real; })()`);
    await press("#out-request .failed button");
    await until("and Try again sends it", answered("request"));
    check(
      "the keyboard focus moves to the form's button",
      (await ask(`document.activeElement.closest("form")?.id`)) === "request",
    );

    for (const width of [390, 768, 1440]) {
      await view.cdp("Emulation.setDeviceMetricsOverride", {
        width,
        height: 900,
        deviceScaleFactor: 1,
        mobile: width === 390,
      });
      await Bun.sleep(100);
      const wide = await ask("document.documentElement.scrollWidth");
      check(`no sideways scroll at ${width} px`, Number(wide) <= width, wide);
    }

    await view.cdp("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: "reduce" }],
    });
    await ask(
      `(() => { document.getElementById("out-request").replaceChildren(); window.moved = 0; const start = document.startViewTransition.bind(document); document.startViewTransition = (change) => { moved++; return start(change); }; })()`,
    );
    await press("#request button");
    await until("it works with reduced motion", answered("request"));
    check("and nothing moves", (await ask("moved")) === "0");
    check(
      "no error on the page",
      (await ask("problems.length")) === "0",
      await ask("problems.join()"),
    );
  } finally {
    view.close();
    Bun.WebView.closeAll();
  }
}

try {
  const base = await address();
  console.log(`playground pid ${child.pid}, page at ${base}`);
  for (const [name, url] of [
    ["the page", base],
    ["its bundle", `${base}/app.js`],
  ] as const) {
    const answer = await fetch(url);
    const text = await answer.text();
    check(`${name} is served`, answer.status === 200, String(answer.status));
    check(
      `${name} has no private key`,
      !text.includes("bxk1.playground") && !text.includes("createDecryptor"),
    );
    if (name === "the page")
      check("it has the public key", text.includes("bxp1.playground."));
  }
  if (chrome === undefined)
    console.log(
      "  SKIPPED the visit: no Chrome was found (set BUN_CHROME_PATH)",
    );
  else await visit(base, chrome);

  console.log("stopping (SIGINT)");
  child.kill("SIGINT");
  const exited = await Promise.race([
    child.exited,
    Bun.sleep(60_000).then(() => "timeout"),
  ]);
  check("the playground exits 0 on SIGINT", exited === 0, String(exited));
  await reader;
} catch (error) {
  failures++;
  console.log("  FAIL the smoke check threw:", error);
} finally {
  if (child.exitCode === null) {
    child.kill("SIGINT");
    await child.exited;
  }
  // Chrome writes to it until it has gone, some time after `close()`.
  for (let left = chrome === undefined ? 1 : 20; left > 0; left--) {
    rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
    await Bun.sleep(100);
  }
}

console.log(`\n${passes} checks passed, ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
