import { BunHttpAdapter, validate } from "@bunnery/common";
import { createSecurity } from "@bunnery/security";
import { captchaProviders, powChallenge } from "@bunnery/security/challenge";
import { installSecurity } from "@bunnery/security/http";
import { z } from "zod";

const security = createSecurity({
  policy: {
    captcha: {
      rules: [
        {
          id: "comments",
          when: { path: { equals: "/comments" } },
          provider: "pow",
        },
      ],
    },
  },
  captcha: captchaProviders({
    // A proof of work: the browser spends a moment of CPU.
    pow: powChallenge({
      secret: "replace-me-with-32-random-characters",
    }),
  }),
});

export const app = new BunHttpAdapter();
await installSecurity(app, security);

const Comment = z.object({ text: z.string().min(1) });
// The refusal @bunnery/security answers, declared so the
// client knows it.
const Refused = z.object({ code: z.string() });
const responses = { 201: Comment, 403: Refused };
app.post(
  "/comments",
  validate({ body: Comment }, { responses }),
  (req, res) => {
    res.status(201).json({ text: req.body.text });
  },
);
