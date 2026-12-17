/**
 * The process of `encryptionLeaks.nest.test.ts`: a Nest application with its
 * own logger, in production mode, and what a client sent it and got back.
 *
 * `bun server.ts <encrypted|plain|control> <secret> <output file>`
 */
import type { BunRequest } from "@bunnery/common";
import { createEncryptor, encryptedFetch } from "@bunnery/encryption";
import { generateEncryptionKeys } from "@bunnery/encryption/server";
import {
  Body,
  Controller,
  Module,
  Post,
  Req,
  UploadedFile,
  UseInterceptors,
  ValidationPipe,
} from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { IsNumber } from "class-validator";
import { Buffer } from "node:buffer";
import process from "node:process";
import { z } from "zod";
import { BunHttpAdapter } from "../../../lib/BunHttpAdapter";
import { Encrypted, EncryptionModule } from "../../../lib/encryption";
import { FileInterceptor } from "../../../lib/interceptors";
import { Validate } from "../../../lib/validate";
import "reflect-metadata";

const [, , mode, secret = "", output = ""] = process.argv;
const keys = generateEncryptionKeys({ id: "leaks" });

class CardDto {
  @IsNumber()
  card!: number;
}

@Controller()
@Encrypted({ maxBytes: 4000, required: mode !== "plain" })
class LeaksController {
  @Post("echo")
  echo(@Body() body: unknown) {
    return body;
  }

  @Post("pipe")
  pipe(@Body(new ValidationPipe()) body: CardDto) {
    return body;
  }

  @Post("schema")
  @Validate({ body: z.object({ card: z.number() }) })
  schema() {}

  @Post("throws")
  throws(@Req() req: BunRequest) {
    // The application's own words: the control is the one that quotes.
    throw new Error(
      mode === "control"
        ? `refused ${JSON.stringify(req.body)}`
        : "the payment service is down",
    );
  }

  @Post("upload")
  @UseInterceptors(FileInterceptor("scan", { limits: { fileSize: 100 } }))
  upload(@UploadedFile() file: unknown) {
    return { file: file !== undefined };
  }
}

@Module({
  imports: [EncryptionModule.forRoot({ keys: keys.privateKey })],
  controllers: [LeaksController],
})
class AppModule {}

const adapter = new BunHttpAdapter(0);
const app = await NestFactory.create(AppModule, adapter);
await app.init();

const wire: string[] = [];
const text = (bytes: ArrayBuffer) => Buffer.from(bytes).toString("latin1");
/** The application, with everything that passes written down. */
const carried = async (request: Request): Promise<Response> => {
  wire.push(
    request.url,
    JSON.stringify([...request.headers]),
    text(await request.clone().arrayBuffer()),
  );
  const response = await adapter.fetch(request);
  wire.push(
    JSON.stringify([...response.headers]),
    text(await response.clone().arrayBuffer()),
  );
  return response;
};
const send: (url: string, init: RequestInit) => Promise<Response> =
  mode === "plain"
    ? (url, init) => carried(new Request(url, init))
    : encryptedFetch(createEncryptor({ publicKeys: keys.publicKey }), {
        fetch: carried,
      });

const outcomes: Record<string, [status: number, encrypted: boolean]> = {};
const post = async (name: string, path: string, body: string | FormData) => {
  const response = await send(`http://x/${path}`, {
    method: "POST",
    body,
    ...(typeof body === "string"
      ? { headers: { "content-type": "application/json" } }
      : {}),
  });
  await response.arrayBuffer();
  outcomes[name] = [
    response.status,
    (response as { encrypted?: boolean }).encrypted === true,
  ];
};

const card = JSON.stringify({ card: secret, [secret]: secret });
await post("success", "echo", card);
await post("a pipe", "pipe", card);
await post("a schema", "schema", card);
await post("a handler that throws", "throws", card);
await post("JSON that does not parse", "echo", `${secret} is not JSON`);
await post("JSON cut short", "echo", `{"card":"${secret}`);
await post("a body too large", "echo", JSON.stringify(secret.repeat(400)));
const form = new FormData();
form.append("card", secret);
form.append("scan", new File([secret], `${secret}.txt`));
await post("an upload", "upload", form);
form.set("scan", new File([secret.repeat(10)], `${secret}.txt`));
await post("an upload over its limit", "upload", form);
form.set("scan", new File([secret], `${secret}.txt`));
form.append(secret, new File([secret], `${secret}.txt`));
await post("a file of another field", "upload", form);

await Bun.write(output, JSON.stringify({ wire: wire.join("\n"), outcomes }));
await app.close();
