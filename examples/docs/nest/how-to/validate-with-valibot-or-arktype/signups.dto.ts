import { SchemaDto } from "@bunnery/nest";
import * as v from "valibot";

const signup = v.object({
  email: v.pipe(v.string(), v.email()),
  age: v.pipe(v.number(), v.integer(), v.minValue(13)),
});

/** What a caller sends to sign up. */
export class SignupDto extends SchemaDto(signup) {}
