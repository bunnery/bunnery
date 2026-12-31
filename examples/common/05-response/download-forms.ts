/**
 * `res.download()` in each of Express 5's forms, with a relative path, a path
 * leaving `root`, and `Content-Disposition` winning over the options'
 * `headers`.
 *
 * ```bash
 * bun 05-response/download-forms.ts
 * ```
 *
 * - **The forms**: `download(path[, cb])`, `download(path, filename[, cb])`,
 *   `download(path, options[, cb])` and `download(path, filename, options[,
 *   cb])`. A function in second or third place is the callback; an object in
 *   second place is the options when nothing or a callback follows it.
 * - **A relative path without `root`** is resolved against the working
 *   directory, as Express does. `sendFile` refuses one: that is the negative
 *   control, answered 500.
 * - **A path leaving `root`** (`../…`) is refused with 403.
 * - **`Content-Disposition`** is the download's, whatever the options'
 *   `headers` say; their other headers are kept.
 * - Run through the adapter's `fetch()`, with no socket.
 */
import type { BunResponse } from "@bunnery/common";
import { join, relative } from "node:path";
import process from "node:process";
import { BunHttpAdapter, noopLogger } from "@bunnery/common";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("res.download(): Express 5's forms");

const fixtures = join(import.meta.dir, "fixtures");
const report = join(fixtures, "report.csv");
const reportText = await Bun.file(report).text();

/** What one download answered, and whether its callback ran. */
interface Answer {
  status: number;
  disposition: string | null;
  body: string;
  called: boolean;
  extra: string | null;
}

/** Serves one `GET /` whose handler is `send`, and answers what it sent. */
async function answer(
  send: (res: BunResponse, done: () => void) => Promise<unknown>,
): Promise<Answer> {
  const app = new BunHttpAdapter(0, { logger: noopLogger });
  let called = false;
  app.get("/", async (_req, res) => {
    await send(res, () => {
      called = true;
    });
  });
  const response = await app.fetch("/");
  return {
    status: response.status,
    disposition: response.headers.get("content-disposition"),
    body: await response.text(),
    called,
    extra: response.headers.get("x-extra"),
  };
}

/* -------------------------------------------------------------------- */
step("download(path, options): the options in second place");
const withOptions = await answer((res) =>
  res.download("report.csv", { root: fixtures }),
);
show("download('report.csv', { root })", withOptions.disposition);
checkEqual("200", withOptions.status, 200);
checkEqual(
  "named after the file",
  withOptions.disposition,
  "attachment; filename=report.csv",
);
checkEqual("the file's bytes", withOptions.body, reportText);

/* -------------------------------------------------------------------- */
step("download(path, options, cb)");
const optionsAndCallback = await answer((res, done) =>
  res.download("report.csv", { root: fixtures }, done),
);
checkEqual("200", optionsAndCallback.status, 200);
check("the callback ran", optionsAndCallback.called);

/* -------------------------------------------------------------------- */
step("download(path, cb)");
const pathAndCallback = await answer((res, done) => res.download(report, done));
checkEqual("200", pathAndCallback.status, 200);
check("the callback ran", pathAndCallback.called);
checkEqual(
  "named after the path",
  pathAndCallback.disposition,
  "attachment; filename=report.csv",
);

/* -------------------------------------------------------------------- */
step("download(path, filename, cb)");
const renamed = await answer((res, done) =>
  res.download(report, "sales-2031.csv", done),
);
checkEqual(
  "the name given",
  renamed.disposition,
  "attachment; filename=sales-2031.csv",
);
check("the callback ran", renamed.called);

/* -------------------------------------------------------------------- */
step("download(path, filename, options, cb): the four-argument form");
const full = await answer((res, done) =>
  res.download("report.csv", "q1.csv", { root: fixtures }, done),
);
checkEqual("the name given", full.disposition, "attachment; filename=q1.csv");
check("the callback ran", full.called);

/* -------------------------------------------------------------------- */
step("a relative path without root: resolved against the working directory");
const fromCwd = relative(process.cwd(), report);
show("the relative path", fromCwd);
const relativeDownload = await answer((res) => res.download(fromCwd));
checkEqual("download() serves it", relativeDownload.status, 200);
checkEqual("the file's bytes", relativeDownload.body, reportText);

// Negative control: sendFile with the same relative path and no root refuses it.
const relativeSendFile = await answer((res) => res.sendFile(fromCwd));
checkEqual(
  "control: sendFile() refuses a relative path, 500",
  relativeSendFile.status,
  500,
);

/* -------------------------------------------------------------------- */
step("a path leaving root is refused");
const escape = await answer((res) =>
  res.download("../download-forms.ts", { root: fixtures }),
);
checkEqual("403", escape.status, 403);
checkEqual("no attachment", escape.disposition, null);

/* -------------------------------------------------------------------- */
step("Content-Disposition wins over the options' headers");
const headers = await answer((res) =>
  res.download("report.csv", "named.csv", {
    root: fixtures,
    headers: { "Content-Disposition": "inline", "x-extra": "kept" },
  }),
);
checkEqual(
  "the download's Content-Disposition",
  headers.disposition,
  "attachment; filename=named.csv",
);
checkEqual("the other header kept", headers.extra, "kept");

summary();
