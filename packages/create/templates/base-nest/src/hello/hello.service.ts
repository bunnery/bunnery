import type { Greeting } from "./hello.dto";
import { Injectable } from "@nestjs/common";

/** Greets people by name. */
@Injectable()
export class HelloService {
  /** A greeting for `name`, in capitals when `shout` is set. */
  greet(name: string, shout: boolean): Greeting {
    const message = `Hello, ${name}!`;
    return { message: shout ? message.toUpperCase() : message };
  }
}
