import type {
  MemoryStorageFile as Photo,
  RouterHandler,
} from "@bunnery/common";
import {
  BunHttpAdapter,
  handleMultipartSingleFile,
  transformUploadOptions,
  UploadError,
  validate,
} from "@bunnery/common";
import { z } from "zod";

declare module "@bunnery/common" {
  interface BunLocals {
    /** The uploaded photo, set by readPhoto. */
    photo?: Photo;
  }
}

const Caption = z.object({ caption: z.string().max(80) });
const Saved = z.object({
  caption: z.string(),
  name: z.string(),
  type: z.string(),
  size: z.number(),
});
const Problem = z.object({ error: z.string() });
const Signup = z.object({
  email: z.email(),
  plan: z.enum(["free", "pro"]),
});

const FORM = "application/x-www-form-urlencoded";
const MAX_BYTES = 5 * 1024 * 1024;
const uploads = transformUploadOptions({
  limits: { fileSize: MAX_BYTES },
});
const checkCaption = validate(
  { body: Caption },
  { responses: { 201: Saved, 400: Problem } },
);
const checkSignup = validate({ body: Signup }, { responses: { 201: Signup } });

// Reads the form: its fields become req.body, which
// validate() checks next, and the file res.locals.photo.
const readPhoto: RouterHandler = async (req, res, next) => {
  const read = handleMultipartSingleFile;
  const form = await read(req, "photo", uploads).catch((error: unknown) => {
    if (error instanceof UploadError) return undefined;
    throw error;
  });
  if (!form?.file) {
    res.status(400).json({ error: "Attach one photo, 5 MB at most" });
    return;
  }
  req.body = form.body;
  res.locals.photo = form.file;
  next();
};

export const app = new BunHttpAdapter();

app
  .post("/photos", readPhoto, checkCaption, (req, res) => {
    const { photo } = res.locals;
    if (photo === undefined) throw new Error("readPhoto sets the photo");
    res.status(201).json({
      caption: req.body.caption,
      name: photo.originalFilename,
      type: photo.mimetype,
      size: photo.size,
    });
  })
  .describe({
    request: {
      files: {
        photo: {
          required: true,
          maxBytes: MAX_BYTES,
          mediaTypes: ["image/png", "image/jpeg"],
        },
      },
    },
  });

app
  .post("/signups", checkSignup, (req, res) => {
    res.status(201).json(req.body);
  })
  .describe({ requestMediaTypes: [FORM] });
