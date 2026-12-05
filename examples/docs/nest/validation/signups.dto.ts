import { SchemaDto } from "@kingsleyweb/bun-nest";
import { z } from "zod";

const signup = z.object({
  email: z.email(),
  age: z.coerce.number().int().min(13),
});

/** What a caller sends to sign up. */
export class SignupDto extends SchemaDto(signup) {}
