import { SchemaDto } from "@bunnery/nest";
import { number, object, string } from "yup";

const signup = object({
  email: string().email().required(),
  age: number().integer().min(13).required(),
});

/** What a caller sends to sign up. */
export class SignupDto extends SchemaDto(signup) {}
