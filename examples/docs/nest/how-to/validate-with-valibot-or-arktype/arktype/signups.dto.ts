import { SchemaDto } from "@bunnery/nest";
import { type } from "arktype";

const signup = type({
  email: "string.email",
  age: "number.integer >= 13",
});

/** What a caller sends to sign up. */
export class SignupDto extends SchemaDto(signup) {}
