/**
 * @bunnery/common's `BunHttpAdapter`, with default options (query, cookie and
 * body parsing on, as an app has them), doing no work the other frameworks
 * skip: no body bytes kept, no file-type sniffing of uploads.
 */
import type { ExpressStyle } from "../shared";
import {
  BunHttpAdapter,
  handleMultipartSingleFile,
  transformUploadOptions,
  validate,
} from "../../../packages/common/lib/index";
import { BENCH_PARSE_BODY } from "../parse-body";
import {
  registerExpressStyle,
  serve,
  ValidatedBody,
  ValidatedQuery,
  validatedReply,
} from "../shared";

interface BodyReq {
  body: unknown;
}
interface JsonRes {
  json: (body: unknown) => unknown;
}

export async function start(): Promise<number> {
  const adapter = new BunHttpAdapter(0, {
    request: { retainBuffer: false, parseBody: BENCH_PARSE_BODY },
  });
  registerExpressStyle(adapter as unknown as ExpressStyle);
  const uploads = transformUploadOptions({ storageType: "memory" });
  adapter.post("/form", (req, res) => {
    res.json((req as BodyReq).body as Record<string, string>);
  });
  adapter.post("/binary", (req, res) => {
    res.json({ size: ((req as BodyReq).body as Uint8Array).length });
  });
  adapter.post("/text", (req, res) => {
    res.json({ length: ((req as BodyReq).body as string).length });
  });
  adapter.post("/xml", (req, res) => {
    res.json({
      n: ((req as BodyReq).body as { root: { n: unknown } }).root.n,
    });
  });
  adapter.post("/upload", async (req, res) => {
    const { body, file } = await handleMultipartSingleFile(
      req,
      "file",
      uploads,
    );
    (res as unknown as JsonRes).json({
      field: (body as { field: string }).field,
      size: file?.size,
    });
  });
  adapter.post(
    "/validated/:id",
    validate(
      { body: ValidatedBody, query: ValidatedQuery },
      { onFailure: "respond" },
    ),
    (req, res) => {
      res.json(validatedReply(req.params.id, req.query, req.body));
    },
  );
  const server = await adapter.listen(0);
  return server.port!;
}

if (import.meta.main) {
  await serve(start);
}
